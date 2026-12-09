/**
 * Lexicon loading and compilation.
 *
 * Terms live in `data/automod-lexicons/*.json` as plain data so they can be
 * edited without a deploy, and are compiled once at load into evasion-tolerant
 * regexes (patterns.ts). Per-guild `extraTerms` / `allowTerms` are merged on
 * top and cached per guild.
 *
 * Term lists are global on purpose: a per-guild wordlist at scale is
 * unmaintainable, and what counts as a slur is a product decision, not a tenant
 * one. Guilds tune *thresholds* and *exemptions*, plus a short local list.
 */

import { promises as fs } from "fs";
import path from "path";
import { getCompiledTerm, clearPatternCache } from "./patterns";
import {
    AUTOMOD_CATEGORIES,
    type AutomodCategory,
    type EvasionLevel,
    type GuildAutomodConfig,
    type LexiconTerm,
} from "./types";

export const LEXICON_DIR = path.join(
    process.cwd(),
    "data",
    "automod-lexicons",
);

export type CompiledTerm = LexiconTerm & {
    evasion: EvasionLevel;
    family: string;
    regex: RegExp;
};

export type CompiledLexicon = {
    terms: CompiledTerm[];
    /** Benign phrases masked out before deny matching. */
    allowPatterns: RegExp[];
    /** Raw allow phrases, for the staff test bench. */
    allowTerms: string[];
    loadedAt: number;
    sources: string[];
    errors: string[];
};

const CATEGORY_SET = new Set<string>(AUTOMOD_CATEGORIES);

const isEvasion = (value: unknown): value is EvasionLevel =>
    value === "strict" || value === "loose" || value === "aggressive";

const clampRating = (value: unknown): number => {
    const parsed =
        typeof value === "number" ? value : Number.parseFloat(String(value));
    if (!Number.isFinite(parsed)) return 3;
    return Math.min(5, Math.max(1, parsed));
};

export const normalizeLexiconTerm = (
    raw: unknown,
    fallbackCategory?: AutomodCategory,
): LexiconTerm | null => {
    if (!raw || typeof raw !== "object") return null;
    const record = raw as Record<string, unknown>;

    const term =
        typeof record.term === "string" ? record.term.trim().toLowerCase() : "";
    if (!term.length || term.length > 80) return null;

    const categoryRaw =
        typeof record.category === "string" ? record.category : fallbackCategory;
    if (!categoryRaw || !CATEGORY_SET.has(categoryRaw)) return null;

    return {
        term,
        category: categoryRaw as AutomodCategory,
        rating: clampRating(record.rating),
        evasion: isEvasion(record.evasion) ? record.evasion : "strict",
        family:
            typeof record.family === "string" && record.family.trim().length
                ? record.family.trim()
                : `${categoryRaw}:lexicon`,
        requiresTarget: record.requiresTarget === true,
        notes: typeof record.notes === "string" ? record.notes : undefined,
    };
};

const compileTerm = (term: LexiconTerm): CompiledTerm => {
    const evasion = term.evasion ?? "strict";
    return {
        ...term,
        evasion,
        family: term.family ?? `${term.category}:lexicon`,
        regex: getCompiledTerm(term.term, evasion),
    };
};

/** Allow phrases are always strict, a fuzzy allowlist would punch holes in
 *  the deny list, which is exactly backwards. */
const compileAllow = (phrase: string): RegExp =>
    getCompiledTerm(phrase, "strict");

let cache: CompiledLexicon | null = null;
let loading: Promise<CompiledLexicon> | null = null;

const readLexiconDir = async (): Promise<{
    terms: LexiconTerm[];
    allow: string[];
    sources: string[];
    errors: string[];
}> => {
    const terms: LexiconTerm[] = [];
    const allow: string[] = [];
    const sources: string[] = [];
    const errors: string[] = [];

    let files: string[] = [];
    try {
        files = (await fs.readdir(LEXICON_DIR)).filter((name) =>
            name.endsWith(".json"),
        );
    } catch {
        errors.push(
            `Lexicon directory missing at ${LEXICON_DIR}; automod will match nothing.`,
        );
        return { terms, allow, sources, errors };
    }

    for (const file of files.sort()) {
        const full = path.join(LEXICON_DIR, file);
        try {
            const parsed = JSON.parse(await fs.readFile(full, "utf-8"));
            sources.push(file);

            const fallbackCategory =
                typeof parsed?.category === "string" &&
                CATEGORY_SET.has(parsed.category)
                    ? (parsed.category as AutomodCategory)
                    : undefined;

            if (Array.isArray(parsed?.allow)) {
                for (const phrase of parsed.allow) {
                    if (typeof phrase === "string" && phrase.trim().length) {
                        allow.push(phrase.trim().toLowerCase());
                    }
                }
            }

            if (Array.isArray(parsed?.terms)) {
                for (const entry of parsed.terms) {
                    const normalized =
                        typeof entry === "string"
                            ? normalizeLexiconTerm(
                                  { term: entry },
                                  fallbackCategory,
                              )
                            : normalizeLexiconTerm(entry, fallbackCategory);
                    if (normalized) terms.push(normalized);
                    else
                        errors.push(
                            `${file}: dropped an invalid term entry (missing term or unknown category).`,
                        );
                }
            }
        } catch (error) {
            errors.push(
                `${file}: ${(error as Error)?.message ?? "failed to parse"}`,
            );
        }
    }

    return { terms, allow, sources, errors };
};

export const loadLexicon = async (
    force = false,
): Promise<CompiledLexicon> => {
    if (cache && !force) return cache;
    if (loading && !force) return loading;

    loading = (async () => {
        const { terms, allow, sources, errors } = await readLexiconDir();

        // De-duplicate on (term, category); the highest rating wins so a term
        // promoted in one file is not silently downgraded by another.
        const byKey = new Map<string, LexiconTerm>();
        for (const term of terms) {
            const key = `${term.category}:${term.term}`;
            const existing = byKey.get(key);
            if (!existing || term.rating > existing.rating) {
                byKey.set(key, term);
            }
        }

        const compiled: CompiledLexicon = {
            terms: Array.from(byKey.values()).map(compileTerm),
            allowPatterns: Array.from(new Set(allow)).map(compileAllow),
            allowTerms: Array.from(new Set(allow)),
            loadedAt: Date.now(),
            sources,
            errors,
        };

        cache = compiled;
        return compiled;
    })();

    try {
        return await loading;
    } finally {
        loading = null;
    }
};

export const reloadLexicon = async () => {
    clearPatternCache();
    cache = null;
    return loadLexicon(true);
};

export const getLoadedLexicon = () => cache;

type GuildLexiconEntry = {
    lexicon: CompiledLexicon;
    signature: string;
    baseLoadedAt: number;
};

const guildLexiconCache = new Map<string, GuildLexiconEntry>();

const signatureFor = (config: GuildAutomodConfig) =>
    JSON.stringify([config.extraTerms, config.allowTerms]);

/**
 * Merge a guild's local terms into the global lexicon.
 *
 * Cached per guild and invalidated whenever the guild's term arrays change or
 * the global lexicon is reloaded.
 */
export const getGuildLexicon = async (
    guildId: string,
    config: GuildAutomodConfig,
): Promise<CompiledLexicon> => {
    const base = await loadLexicon();
    const signature = signatureFor(config);
    const cached = guildLexiconCache.get(guildId);
    if (
        cached &&
        cached.signature === signature &&
        cached.baseLoadedAt === base.loadedAt
    ) {
        return cached.lexicon;
    }

    const extras = (config.extraTerms ?? [])
        .map((entry) => normalizeLexiconTerm(entry))
        .filter((entry): entry is LexiconTerm => Boolean(entry))
        .map(compileTerm);

    const allowTerms = Array.from(
        new Set([
            ...base.allowTerms,
            ...(config.allowTerms ?? [])
                .filter((value) => typeof value === "string")
                .map((value) => value.trim().toLowerCase())
                .filter(Boolean),
        ]),
    );

    const merged: CompiledLexicon = {
        terms: [...base.terms, ...extras],
        allowPatterns: allowTerms.map(compileAllow),
        allowTerms,
        loadedAt: base.loadedAt,
        sources: base.sources,
        errors: base.errors,
    };

    guildLexiconCache.set(guildId, {
        lexicon: merged,
        signature,
        baseLoadedAt: base.loadedAt,
    });
    return merged;
};

export const invalidateGuildLexicon = (guildId?: string) => {
    if (guildId) guildLexiconCache.delete(guildId);
    else guildLexiconCache.clear();
};
