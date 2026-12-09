// Staff-curated domain reputation.
//
// The blocklist starts empty and only ever grows from review (see the header of
// AutomodService/domains.ts for why the evidence corpus contains no malicious
// hosts), so this route is the entire mechanism by which the product learns
// that a domain is bad. A `block` here applies to every guild the bot is in,
// which is why the writes are audited.

import type { Request, Response } from "express";

import {
    isSeedAllowed,
    listDomains,
    normalizeDomainKey,
    removeDomain,
    upsertDomain,
    type DomainRecord,
} from "@/services/AutomodService/domains";
import {
    AUTOMOD_CATEGORIES,
    AUTOMOD_CATEGORY_LABELS,
    type AutomodCategory,
    type AutomodDomainVerdict,
} from "@/services/AutomodService/types";
import { writeStaffAudit } from "@/services/StaffOSService/audit";
import { Prisma } from "@/utils/prisma";
import {
    readBodyString,
    readQueryString,
    requireAutomodApi,
    requireAutomodMutation,
} from "./_shared";

const VERDICTS = new Set<string>(["allow", "watch", "block"]);
const CATEGORY_SET = new Set<string>(AUTOMOD_CATEGORIES);

const DEFAULT_TAKE = 100;
const MAX_TAKE = 500;
const MAX_NOTES = 500;

const readNumber = (value: string, fallback: number) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : fallback;
};

const iso = (value: Date | string | null | undefined) => {
    if (!value) return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isFinite(date.getTime()) ? date.toISOString() : null;
};

/**
 * Attach the counter columns to the rows `listDomains` returned.
 *
 * `DomainRecord` intentionally carries only what the detector hot path needs
 * (domain / verdict / category / notes), so hits and first/last-seen are read
 * separately here rather than by widening the record the engine passes around.
 * One extra query on a staff surface that pages at most 500 rows.
 */
const withCounters = async (records: DomainRecord[]) => {
    const domains = records.map((record) => record.domain).filter(Boolean);
    if (!domains.length) return [];

    const counters = await Prisma.automodDomain
        .findMany({
            where: { domain: { in: domains } },
            select: {
                domain: true,
                hits: true,
                firstSeenAt: true,
                lastSeenAt: true,
                createdById: true,
            },
        })
        .catch(() => [] as Array<{
            domain: string;
            hits: number | null;
            firstSeenAt: Date | null;
            lastSeenAt: Date | null;
            createdById: string | null;
        }>);

    const byDomain = new Map(counters.map((row) => [row.domain, row]));

    return records.map((record) => {
        const counter = byDomain.get(record.domain);
        return {
            domain: record.domain,
            verdict: record.verdict,
            category: record.category,
            categoryLabel:
                AUTOMOD_CATEGORY_LABELS[record.category] ?? record.category,
            notes: record.notes,
            hits: counter?.hits ?? 0,
            firstSeenAt: iso(counter?.firstSeenAt),
            lastSeenAt: iso(counter?.lastSeenAt),
            createdById: counter?.createdById ?? null,
        };
    });
};

export async function GET(req: Request, res: Response) {
    const context = await requireAutomodApi(req, res);
    if (!context) return;

    const verdict = readQueryString(req.query.verdict);
    const category = readQueryString(req.query.category);

    const records = await listDomains({
        verdict: VERDICTS.has(verdict)
            ? (verdict as AutomodDomainVerdict)
            : undefined,
        category: CATEGORY_SET.has(category)
            ? (category as AutomodCategory)
            : undefined,
        search: readQueryString(req.query.search).trim() || undefined,
        take: Math.min(
            MAX_TAKE,
            Math.max(1, readNumber(readQueryString(req.query.take), DEFAULT_TAKE)),
        ),
        skip: Math.max(0, readNumber(readQueryString(req.query.skip), 0)),
    });

    return res.json({ success: true, domains: await withCounters(records) });
}

export async function POST(req: Request, res: Response) {
    const context = await requireAutomodMutation(req, res);
    if (!context) return;

    // Every row this route writes is GLOBAL: `upsertDomain` stores `guildId:
    // null` and `getCachedDomainVerdict` is keyed on the domain alone, so a
    // `block` here deletes messages in every guild the bot is in and a `remove`
    // un-blocks a live attack host everywhere at once. Department membership in
    // one guild cannot be authority over every other tenant, and there is no
    // guild scope to fall back to (unlike every other route in this folder),
    // so the write is restricted to superusers rather than merely scoped.
    // Deliberately covers `remove` too, both directions have the same blast
    // radius.
    if (!context.access.isSuperuser) {
        return res.status(403).json({
            success: false,
            error: "Domain verdicts apply to every server the bot is in, so only a VinDevs superuser can add or remove one.",
        });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const action = readBodyString(body.action, 20) || "upsert";
    // 253 is the DNS ceiling `upsertDomain` also enforces.
    const domain = normalizeDomainKey(readBodyString(body.domain, 300));

    if (!domain) {
        return res
            .status(400)
            .json({ success: false, error: "Enter a domain." });
    }

    if (action === "remove") {
        const removed = await removeDomain(domain);
        if (!removed) {
            return res.status(500).json({
                success: false,
                error: "That domain could not be removed.",
            });
        }
        void writeStaffAudit({
            guildId: "global",
            actorId: context.session.user.id,
            action: "automod.domain.remove",
            targetId: domain,
        }).catch(() => null);
        return res.json({ success: true, domain, removed: true });
    }

    if (action !== "upsert") {
        return res
            .status(400)
            .json({ success: false, error: "Unknown action." });
    }

    const verdict = readBodyString(body.verdict, 20);
    const category = readBodyString(body.category, 40);

    const resolvedVerdict: AutomodDomainVerdict = VERDICTS.has(verdict)
        ? (verdict as AutomodDomainVerdict)
        : "watch";

    // Same refusal the review-card button makes (`collectDomains` in
    // AutomodReview.ts): blocking a seed-allowlisted host, discord.gg,
    // roblox.com, imgur.com, would delete ordinary messages in every guild at
    // once. `allow`/`watch` on those hosts is harmless and stays permitted.
    if (resolvedVerdict === "block" && isSeedAllowed(domain)) {
        return res.status(400).json({
            success: false,
            error: `\`${domain}\` is on the seed allow list. Blocking it applies to every guild, so it is refused here.`,
        });
    }

    const record = await upsertDomain({
        domain,
        verdict: resolvedVerdict,
        category: CATEGORY_SET.has(category)
            ? (category as AutomodCategory)
            : "scam",
        notes: readBodyString(body.notes, MAX_NOTES) || null,
        createdById: context.session.user.id,
        // Deliberately not guild-scoped: `getCachedDomainVerdict` does not take
        // a guild id, so stamping one on the row would advertise a scoping the
        // engine does not implement.
        guildId: null,
    });

    if (!record) {
        // upsertDomain returns null for a rejected key (no dot, over-long) as
        // well as for a failed write, and both must surface, telling staff a
        // domain is blocked when it is not is the worst outcome here.
        return res.status(400).json({
            success: false,
            error: "That domain could not be saved. Use a full hostname, e.g. example.com.",
        });
    }

    void writeStaffAudit({
        guildId: "global",
        actorId: context.session.user.id,
        action: "automod.domain.upsert",
        targetId: record.domain,
        metadata: { verdict: record.verdict, category: record.category },
    }).catch(() => null);

    return res.json({
        success: true,
        domain: (await withCounters([record]))[0] ?? null,
    });
}
