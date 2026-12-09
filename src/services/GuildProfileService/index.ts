import { promises as fs } from "fs";
import path from "path";
import {
    isMissingJsonFileError,
    writeJsonFileAtomic,
} from "@/utils/jsonPersistence";

export type GuildProfileLink = {
    label: string;
    url: string;
};

export type GuildProfileContent = {
    heroTitle?: string | null;
    heroBlurb?: string | null;
    overview?: string | null;
    highlights?: string[];
    images?: string[];
    links?: GuildProfileLink[];
    updatedAt?: string | null;
    updatedBy?: string | null;
};

const PROFILE_PATH = path.join(process.cwd(), "data", "guild-profiles.json");
let profilesStoreHealthy = true;

const trimString = (value: unknown) =>
    typeof value === "string" ? value.trim() : "";

const normalizeLines = (value: unknown, limit: number) => {
    const raw = Array.isArray(value) ? value : [];
    const entries = raw
        .map((entry) => trimString(entry))
        .filter(Boolean)
        .slice(0, limit);
    return entries.length ? entries : [];
};

const normalizeUrls = (value: unknown, limit: number) => {
    const raw = Array.isArray(value) ? value : [];
    const entries = raw
        .map((entry) => trimString(entry))
        .filter(Boolean)
        .map((entry) => {
            try {
                const url = entry.includes("://")
                    ? new URL(entry)
                    : new URL("https://" + entry);
                if (!["http:", "https:"].includes(url.protocol)) return null;
                return url.toString();
            } catch {
                return null;
            }
        })
        .filter((entry): entry is string => Boolean(entry))
        .slice(0, limit);
    return entries.length ? entries : [];
};

const normalizeLinks = (value: unknown, limit: number) => {
    const raw = Array.isArray(value) ? value : [];
    const entries: GuildProfileLink[] = [];
    for (const entry of raw) {
        if (!entry || typeof entry !== "object") continue;
        const label = trimString((entry as { label?: unknown }).label);
        const urlRaw = trimString((entry as { url?: unknown }).url);
        if (!urlRaw) continue;
        try {
            const url = urlRaw.includes("://")
                ? new URL(urlRaw)
                : new URL("https://" + urlRaw);
            if (!["http:", "https:"].includes(url.protocol)) continue;
            entries.push({
                label: label || url.hostname,
                url: url.toString(),
            });
        } catch {
            continue;
        }
        if (entries.length >= limit) break;
    }
    return entries;
};

const normalizeProfile = (input: unknown): GuildProfileContent => {
    if (!input || typeof input !== "object") {
        return {};
    }
    const payload = input as GuildProfileContent;
    const heroTitle = trimString(payload.heroTitle);
    const heroBlurb = trimString(payload.heroBlurb);
    const overview = trimString(payload.overview);
    return {
        heroTitle: heroTitle || null,
        heroBlurb: heroBlurb || null,
        overview: overview || null,
        highlights: normalizeLines(payload.highlights, 8),
        images: normalizeUrls(payload.images, 6),
        links: normalizeLinks(payload.links, 6),
        updatedAt:
            typeof payload.updatedAt === "string" ? payload.updatedAt : null,
        updatedBy:
            typeof payload.updatedBy === "string" ? payload.updatedBy : null,
    };
};

const ensureProfilePath = async () => {
    const dir = path.dirname(PROFILE_PATH);
    await fs.mkdir(dir, { recursive: true }).catch(() => undefined);
};

const loadAllProfiles = async (): Promise<Record<string, GuildProfileContent>> => {
    try {
        const raw = await fs.readFile(PROFILE_PATH, "utf-8");
        const parsed = JSON.parse(raw);
        profilesStoreHealthy = true;
        if (!parsed || typeof parsed !== "object") return {};
        const entries: Record<string, GuildProfileContent> = {};
        Object.entries(parsed as Record<string, unknown>).forEach(
            ([key, value]) => {
                entries[key] = normalizeProfile(value);
            }
        );
        return entries;
    } catch (error) {
        if (!isMissingJsonFileError(error)) {
            profilesStoreHealthy = false;
            console.error(
                "Failed to load guild profile store; refusing to overwrite existing disk data.",
                error
            );
            return {};
        }
        profilesStoreHealthy = true;
        return {};
    }
};

export const loadGuildProfile = async (
    guildId: string
): Promise<GuildProfileContent> => {
    const all = await loadAllProfiles();
    return all[guildId] ?? {};
};

export const saveGuildProfile = async (
    guildId: string,
    profile: Partial<GuildProfileContent> & { updatedBy?: string | null }
): Promise<GuildProfileContent> => {
    const all = await loadAllProfiles();
    const current = all[guildId] ?? {};
    const merged = { ...current, ...profile };
    const normalized = normalizeProfile(merged);
    if (profile.updatedBy) {
        normalized.updatedBy = profile.updatedBy;
        normalized.updatedAt = new Date().toISOString();
    }
    all[guildId] = normalized;
    if (!profilesStoreHealthy) {
        throw new Error(
            "Guild profile storage is unhealthy; refusing to overwrite disk data."
        );
    }
    await ensureProfilePath();
    await writeJsonFileAtomic(PROFILE_PATH, all);
    return normalized;
};
