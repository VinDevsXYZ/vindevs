// Automod runtime health.
//
// Everything reported here is PROCESS-LOCAL: latency samples, the per-guild
// action breakers, the AI circuit and the hourly budget windows all live in
// memory and reset on restart. Nothing on this route reads a durable counter,
// and the dashboard says so, a "0 tripped guilds" reading after a deploy means
// the process is new, not that the incident is over.

import type { Request, Response } from "express";

import {
    getAiCircuitState,
    getTrippedGuilds,
    rearm,
} from "@/services/AutomodService/circuitBreaker";
import { aiDisabledByEnv, getBudgetState } from "@/services/AutomodService/budget";
import {
    AUTOMOD_AI_PROVIDER,
    isAutomodAiAvailable,
    resolveAutomodAiModels,
} from "@/services/AutomodService/aiClassifier";
import { getLatencyStats } from "@/services/AutomodService/engine";
import { loadLexicon, reloadLexicon } from "@/services/AutomodService/lexicon";
import { getDomainCacheStats } from "@/services/AutomodService/domains";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import {
    readBodyString,
    readQueryString,
    requireAutomodApi,
    requireAutomodMutation,
    resolveAutomodGuildScope,
    resolveRequestedGuildId,
} from "./_shared";

export async function GET(req: Request, res: Response) {
    const context = await requireAutomodApi(req, res);
    if (!context) return;

    const scope = await resolveAutomodGuildScope(context);
    const resolved = resolveRequestedGuildId(
        scope,
        readQueryString(req.query.guildId),
    );
    const guildId = resolved.ok ? resolved.guildId : null;

    const nameById = new Map(
        scope.guilds.map((guild) => [guild.id, guild.name]),
    );
    // A breaker latch is guild state, so a moderator only sees latches in the
    // guilds they cover. Superusers see the whole process.
    const tripped = getTrippedGuilds()
        .filter(
            (entry) => scope.allowAllGuilds || nameById.has(entry.guildId),
        )
        .map((entry) => ({
            ...entry,
            guildName: nameById.get(entry.guildId) ?? null,
        }));

    // `loadLexicon` is cached after the first call; this neither reloads nor
    // recompiles, it just reports what the engine is currently matching against.
    const lexicon = await loadLexicon().catch(() => null);

    return res.json({
        success: true,
        guildId,
        processLocal: true,
        latency: getLatencyStats(),
        tripped,
        aiCircuit: getAiCircuitState(),
        aiDisabledByEnv,
        // The classifier is pinned to one provider with no fallback, so
        // "configured" is a precondition, not a preference. Reported here so a
        // guild that has switched AI review on can see that it is inert.
        aiProvider: AUTOMOD_AI_PROVIDER,
        aiProviderConfigured: isAutomodAiAvailable(),
        // The exact pool this layer may use, free-tier only by default. Listed
        // so an operator can confirm at a glance that no paid model is reachable.
        aiModels: resolveAutomodAiModels(),
        // Budget windows are per guild, so this is only meaningful once one is
        // selected. `getBudgetState` never creates a window, so asking is free.
        budget: guildId ? getBudgetState(guildId) : null,
        lexicon: lexicon
            ? {
                  terms: lexicon.terms.length,
                  allowTerms: lexicon.allowTerms.length,
                  sources: lexicon.sources,
                  errors: lexicon.errors,
                  loadedAt: new Date(lexicon.loadedAt).toISOString(),
              }
            : null,
        domainCache: getDomainCacheStats(),
    });
}

export async function POST(req: Request, res: Response) {
    const context = await requireAutomodMutation(req, res);
    if (!context) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const action = readBodyString(body.action, 32);

    if (action === "reload_lexicon") {
        const lexicon = await reloadLexicon().catch(() => null);
        if (!lexicon) {
            return res.status(500).json({
                success: false,
                error: "The lexicons could not be reloaded.",
            });
        }
        void writeStaffAudit({
            guildId: "global",
            actorId: context.session.user.id,
            action: "automod.lexicon.reload",
            metadata: {
                terms: lexicon.terms.length,
                errors: lexicon.errors.length,
            },
        }).catch(() => null);
        return res.json({
            success: true,
            lexicon: {
                terms: lexicon.terms.length,
                allowTerms: lexicon.allowTerms.length,
                sources: lexicon.sources,
                errors: lexicon.errors,
                loadedAt: new Date(lexicon.loadedAt).toISOString(),
            },
        });
    }

    if (action !== "rearm") {
        return res
            .status(400)
            .json({ success: false, error: "Unknown action." });
    }

    const scope = await resolveAutomodGuildScope(context);
    const resolved = resolveRequestedGuildId(
        scope,
        readBodyString(body.guildId, 100),
    );
    if (!resolved.ok || !resolved.guildId) {
        return res.status(400).json({
            success: false,
            error: resolved.ok
                ? "Pick the server to re-arm."
                : resolved.error,
        });
    }

    // Manual by design: the latch exists because something enforced far more
    // than it should have, and an auto-reset would hide the incident. Clearing
    // it is a decision with a name attached to it.
    rearm(resolved.guildId);

    void writeStaffAudit({
        guildId: resolved.guildId,
        actorId: context.session.user.id,
        action: "automod.breaker.rearm",
    }).catch(() => null);

    return res.json({
        success: true,
        guildId: resolved.guildId,
        tripped: getTrippedGuilds().map((entry) => entry.guildId),
    });
}
