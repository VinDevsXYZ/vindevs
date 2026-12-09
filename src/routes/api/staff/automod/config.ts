// Per-guild automod configuration.
//
//   GET  ?guildId=, the stored config plus the shipped defaults, so the editor
//                    can show staff exactly what they have changed.
//   POST          , mode and per-category threshold edits.
//
// Only the fields the dashboard actually edits are accepted. Everything else
// (exemptions, link policy, AI budgets, local terms) is left to the Discord
// setup flow that owns it, so a partial PATCH from here can never blank it.

import type { Request, Response } from "express";

import {
    getAutomodConfig,
    saveAutomodConfig,
} from "@/services/AutomodService/config";
import {
    DEFAULT_THRESHOLDS,
    DEFAULT_TIMEOUT_LADDER_MS,
    isLockedAutomodCategory,
} from "@/services/AutomodService/scoring";
import {
    AUTOMOD_CATEGORIES,
    AUTOMOD_CATEGORY_LABELS,
    ALWAYS_REMOVE_CATEGORIES,
    NEVER_PUNISH_CATEGORIES,
    type AutomodCategory,
    type CategorySettings,
    type CategoryThresholds,
    type GuildAutomodConfig,
} from "@/services/AutomodService/types";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import {
    readBodyString,
    readQueryString,
    requireAutomodApi,
    requireAutomodMutation,
    resolveAutomodGuildScope,
    resolveRequestedGuildId,
} from "./_shared";

const THRESHOLD_KEYS = [
    "log",
    "flag",
    "delete",
    "warn",
    "timeout",
    "escalate",
] as const;

const MODES = new Set<string>(["off", "shadow", "enforce"]);

const describeCategory = (category: AutomodCategory) => ({
    category,
    label: AUTOMOD_CATEGORY_LABELS[category],
    /** Hard product rules the scorer applies regardless of configuration. */
    neverPunishes: NEVER_PUNISH_CATEGORIES.includes(category),
    alwaysRemoves: ALWAYS_REMOVE_CATEGORIES.includes(category),
    /** Cannot be switched off, the POST below rejects `enabled: false` here. */
    locked: isLockedAutomodCategory(category),
    defaults: DEFAULT_THRESHOLDS[category],
});

export async function GET(req: Request, res: Response) {
    const context = await requireAutomodApi(req, res);
    if (!context) return;

    const scope = await resolveAutomodGuildScope(context);
    const resolved = resolveRequestedGuildId(
        scope,
        readQueryString(req.query.guildId),
    );
    if (!resolved.ok) {
        return res.status(400).json({ success: false, error: resolved.error });
    }
    if (!resolved.guildId) {
        return res.status(400).json({
            success: false,
            error: "Pick one server to read its configuration.",
        });
    }

    const config = await getAutomodConfig(resolved.guildId);

    return res.json({
        success: true,
        guildId: resolved.guildId,
        config: {
            mode: config.mode,
            enforceAfter: config.enforceAfter,
            enforceCategories: config.enforceCategories,
            categories: config.categories,
            updatedAt: config.updatedAt,
            updatedBy: config.updatedBy,
        },
        categories: AUTOMOD_CATEGORIES.map(describeCategory),
        defaultTimeoutLadderMs: DEFAULT_TIMEOUT_LADDER_MS,
    });
}

/**
 * Read one category's edits.
 *
 * A rung sent as `null`, `""` or omitted falls back to the shipped default,
 * that is `normalizeAutomodConfig`'s rule, not this route's, and the UI has to
 * say so: a blank field means "use the default", never "never reach this rung".
 */
const readCategoryPatch = (raw: unknown): Partial<CategorySettings> | null => {
    if (!raw || typeof raw !== "object") return null;
    const source = raw as Record<string, unknown>;
    const patch: Partial<CategorySettings> = {};

    if (typeof source.enabled === "boolean") patch.enabled = source.enabled;

    if (source.thresholds && typeof source.thresholds === "object") {
        const rawThresholds = source.thresholds as Record<string, unknown>;
        const thresholds: CategoryThresholds = {};
        let touched = false;
        for (const key of THRESHOLD_KEYS) {
            const value = rawThresholds[key];
            if (value === undefined || value === null || value === "") {
                touched = true;
                continue;
            }
            const parsed = Number(value);
            if (!Number.isFinite(parsed)) continue;
            thresholds[key] = Math.min(100, Math.max(0, Math.round(parsed)));
            touched = true;
        }
        // saveAutomodConfig merges categories one level deep, so sending a
        // `thresholds` object replaces that category's rungs wholesale. The
        // editor always submits every rung, which is what makes that safe.
        if (touched) patch.thresholds = thresholds;
    }

    return Object.keys(patch).length ? patch : null;
};

export async function POST(req: Request, res: Response) {
    const context = await requireAutomodMutation(req, res);
    if (!context) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const scope = await resolveAutomodGuildScope(context);
    const resolved = resolveRequestedGuildId(
        scope,
        readBodyString(body.guildId, 100),
    );
    if (!resolved.ok) {
        return res.status(400).json({ success: false, error: resolved.error });
    }
    if (!resolved.guildId) {
        return res.status(400).json({
            success: false,
            error: "Pick one server to configure.",
        });
    }
    const guildId = resolved.guildId;

    const patch: Partial<GuildAutomodConfig> = {};

    const mode = readBodyString(body.mode, 20);
    if (mode) {
        if (!MODES.has(mode)) {
            return res
                .status(400)
                .json({ success: false, error: "Unknown automod mode." });
        }
        patch.mode = mode as GuildAutomodConfig["mode"];
    }

    if (body.categories && typeof body.categories === "object") {
        const source = body.categories as Record<string, unknown>;
        const categories: Partial<Record<AutomodCategory, CategorySettings>> =
            {};
        for (const category of AUTOMOD_CATEGORIES) {
            const entry = readCategoryPatch(source[category]);
            if (!entry) continue;
            // Child safety and self-harm are product guarantees, not settings.
            // The scorer already refuses to honour a stored `enabled: false` for
            // them, but a write that silently does nothing is its own hazard: it
            // would leave the dashboard showing a category as off while the
            // engine keeps acting on it. Reject the write instead of storing a
            // lie.
            if (entry.enabled === false && isLockedAutomodCategory(category)) {
                return res.status(400).json({
                    success: false,
                    error: `${AUTOMOD_CATEGORY_LABELS[category]} cannot be switched off, it is a hard product rule, not a per-guild setting.`,
                });
            }
            // Cast: `saveAutomodConfig` merges each entry over the stored
            // settings, so a partial is the intended payload even though the
            // config type declares the full CategorySettings.
            categories[category] = entry as CategorySettings;
        }
        if (Object.keys(categories).length) {
            patch.categories = categories as GuildAutomodConfig["categories"];
        }
    }

    if (!Object.keys(patch).length) {
        return res
            .status(400)
            .json({ success: false, error: "Nothing to change." });
    }

    const before = await getAutomodConfig(guildId);
    const saved = await saveAutomodConfig(
        guildId,
        patch,
        context.session.user.id,
    );

    // saveAutomodConfig deliberately returns the config still in effect when the
    // write fails, so a caller cannot tell success from failure by inspecting
    // the payload. `updatedAt` is re-stamped on every successful write, so an
    // unchanged timestamp is the one available failure signal. Two writes inside
    // the same millisecond would read as a failure; the cost of that is a
    // spurious error message, not a lost edit.
    if (saved.updatedAt === before.updatedAt) {
        return res.status(500).json({
            success: false,
            error: "The configuration could not be saved.",
            config: {
                mode: saved.mode,
                categories: saved.categories,
                updatedAt: saved.updatedAt,
                updatedBy: saved.updatedBy,
            },
        });
    }

    void writeStaffAudit({
        guildId,
        actorId: context.session.user.id,
        action: "automod.config.update",
        metadata: {
            mode: patch.mode ?? null,
            categories: patch.categories
                ? Object.keys(patch.categories)
                : [],
        },
    }).catch(() => null);

    return res.json({
        success: true,
        guildId,
        config: {
            mode: saved.mode,
            enforceAfter: saved.enforceAfter,
            enforceCategories: saved.enforceCategories,
            categories: saved.categories,
            updatedAt: saved.updatedAt,
            updatedBy: saved.updatedBy,
        },
    });
}
