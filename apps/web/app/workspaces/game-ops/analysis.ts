import {
    securityChecks,
    securityExposure,
    securityRemediation,
    securitySeverity,
    type ExperienceReading,
    type PriceFinding,
    type PriceLadder,
    type PrivateGameReading,
    type SecurityCheck,
    type SecurityFinding,
    type SecurityPosture,
    type SecurityStatus,
} from "@contracts/game-operations";

function object(value: unknown, label: string): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value))
        throw new Error(`${label} must be an object.`);
    return value as Record<string, unknown>;
}

function date(value: unknown, label: string) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
        throw new Error(`${label} must use YYYY-MM-DD.`);
    const time = new Date(`${value}T00:00:00Z`);
    if (
        !Number.isFinite(time.getTime()) ||
        time.toISOString().slice(0, 10) !== value
    )
        throw new Error(`${label} isn’t a valid date.`);
    return value;
}

function count(value: unknown, label: string) {
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
        throw new Error(`${label} must be a whole number of zero or more.`);
    return value;
}

function id(value: unknown, label: string) {
    if (typeof value !== "string" || !/^[1-9]\d{0,15}$/.test(value))
        throw new Error(`${label} must be an ID in quotes.`);
    return value;
}

const securityKeys = Object.keys(securityChecks) as SecurityCheck[];

export function parsePrivateReading(
    input: string,
    ownUniverse: string,
): PrivateGameReading {
    if (input.length > 100_000)
        throw new Error("Choose a game report smaller than 100 KB.");
    let json: unknown;
    try {
        json = JSON.parse(input);
    } catch {
        throw new Error(
            "This isn’t valid JSON. Start with the report template below.",
        );
    }
    const raw = object(json, "The report");
    const universeId = id(raw.universeId, "Universe ID");
    if (universeId !== ownUniverse)
        throw new Error(
            "This report belongs to a different experience. Check the Universe ID.",
        );
    const startDate = date(raw.startDate, "Start date");
    const endDate = date(raw.endDate, "End date");
    if (startDate > endDate)
        throw new Error("The start date must be on or before the end date.");

    const report: PrivateGameReading = { universeId, startDate, endDate };
    for (const key of [
        "activePlayers",
        "payingPlayers",
        "earnedRobux",
    ] as const) {
        if (raw[key] !== undefined && raw[key] !== null)
            report[key] = count(raw[key], key);
    }
    if (
        report.payingPlayers !== undefined &&
        (report.activePlayers === undefined ||
            report.payingPlayers > report.activePlayers)
    ) {
        throw new Error(
            "Include activePlayers for the same dates. payingPlayers cannot exceed activePlayers.",
        );
    }
    if (raw.nextDay != null) {
        const nextDay = object(raw.nextDay, "nextDay");
        const newPlayers = count(nextDay.newPlayers, "New players");
        const returned = count(nextDay.returned, "Players who returned");
        if (returned > newPlayers)
            throw new Error(
                "Players who returned can’t exceed the original cohort.",
            );
        report.nextDay = { newPlayers, returned };
    }
    if (raw.firstSession != null) {
        const session = object(raw.firstSession, "firstSession");
        const joined = count(session.joined, "Players who joined");
        const firstAction = count(
            session.firstAction,
            "Players who took the first action",
        );
        const firstReward = count(
            session.firstReward,
            "Players who got the first reward",
        );
        if (firstReward > firstAction || firstAction > joined)
            throw new Error(
                "First-session counts must go from joined to first action to first reward, using the same players.",
            );
        report.firstSession = { joined, firstAction, firstReward };
    }
    if (raw.passFunnel != null) {
        if (!Array.isArray(raw.passFunnel) || raw.passFunnel.length > 25)
            throw new Error("Use a list of up to 25 pass funnels.");
        const seen = new Set<string>();
        report.passFunnel = raw.passFunnel.map((entry) => {
            const pass = object(entry, "A pass funnel");
            const passId = id(pass.passId, "Pass ID");
            const shown = count(pass.shown, "Players who saw the offer");
            const prompted = count(
                pass.prompted,
                "Players who opened the prompt",
            );
            const purchased = count(pass.purchased, "Players who bought");
            if (purchased > prompted || prompted > shown)
                throw new Error(
                    `Pass ${passId}: counts must go from seen to prompted to purchased.`,
                );
            if (seen.has(passId))
                throw new Error(
                    `Pass ${passId} appears twice. Use one funnel per pass.`,
                );
            seen.add(passId);
            return { passId, shown, prompted, purchased };
        });
    }
    if (raw.security != null) {
        const security = object(raw.security, "security");
        const reviewedOn = date(security.reviewedOn, "Security review date");
        const data = object(security.checks, "Security checks");
        const checks: Partial<Record<SecurityCheck, SecurityStatus>> = {};
        for (const key of securityKeys) {
            const value = data[key];
            if (value == null) continue;
            if (
                value !== "pass" &&
                value !== "needs-review" &&
                value !== "unverified"
            )
                throw new Error(
                    `Security check ${key} needs pass, needs-review, or unverified.`,
                );
            checks[key] = value;
        }
        report.security = { reviewedOn, checks };
    }
    if (Object.keys(report).length === 3)
        throw new Error(
            "Add at least one reading before you import the report.",
        );
    return report;
}

export function makePrivateTemplate(universeId: string) {
    const today = new Date().toISOString().slice(0, 10);
    return JSON.stringify(
        {
            universeId,
            startDate: today,
            endDate: today,
            activePlayers: null,
            payingPlayers: null,
            earnedRobux: null,
            nextDay: null,
            firstSession: null,
            passFunnel: [],
            security: {
                reviewedOn: today,
                checks: Object.fromEntries(
                    securityKeys.map((key) => [key, "unverified"]),
                ),
            },
        },
        null,
        2,
    );
}

export const rate = (part: number, whole: number) =>
    whole > 0 ? part / whole : null;

/**
 * Reads a game's own price ladder straight out of its catalogue. Nothing is
 * entered by hand: a pass is in the ladder if Roblox says it is on sale and
 * publishes a price, and in `unbuyable` if it exists but cannot be bought.
 */
export function priceLadder(game: ExperienceReading): PriceLadder {
    const prices = game.passes
        .flatMap((pass) =>
            pass.onSale !== false && pass.price !== null ? [pass.price] : [],
        )
        .sort((a, b) => a - b);
    const unbuyable = game.passes.flatMap<PriceLadder["unbuyable"][number]>(
        (pass) =>
            pass.onSale === false
                ? [{ id: pass.id, name: pass.name, reason: "off-sale" }]
                : pass.price === null
                  ? [{ id: pass.id, name: pass.name, reason: "no-price" }]
                  : [],
    );
    const middle = Math.floor(prices.length / 2);
    return {
        prices,
        entry: prices[0] ?? null,
        median: prices.length
            ? prices.length % 2
                ? prices[middle]
                : Math.round((prices[middle - 1] + prices[middle]) / 2)
            : null,
        top: prices.length ? prices[prices.length - 1] : null,
        unbuyable,
    };
}

/**
 * Price bands rather than exact figures, because two games charging 99 and 120
 * Robux are making the same offer and a comparison that treats them as a gap is
 * noise. The edges follow how Roblox passes are actually priced: an impulse
 * buy, a standard perk, a premium perk, and a whale tier.
 */
export const BANDS = [
    { id: "impulse", label: "Under 100", min: 0, max: 99 },
    { id: "standard", label: "100 to 299", min: 100, max: 299 },
    { id: "premium", label: "300 to 699", min: 300, max: 699 },
    { id: "high", label: "700 to 1,499", min: 700, max: 1499 },
    { id: "top", label: "1,500 and up", min: 1500, max: Infinity },
] as const;

export const bandOf = (price: number) =>
    BANDS.find((band) => price >= band.min && price <= band.max) ?? BANDS[0];

const robux = (amount: number) =>
    `${new Intl.NumberFormat("en").format(amount)} Robux`;

/**
 * The comparison runs on every read, from the catalogues alone. Roblox does not
 * publish anyone's sales, so a finding can say what a player is able to buy and
 * at what price, and never how much anyone sold.
 */
export function priceFindings(
    own: ExperienceReading,
    peers: ExperienceReading[],
): PriceFinding[] {
    const mine = priceLadder(own);
    const findings: PriceFinding[] = [];

    // A pass nobody can buy is the only finding that costs money on its own, so
    // it comes first whether or not there is anything to compare against.
    if (mine.unbuyable.length) {
        const offSale = mine.unbuyable.filter(
            ({ reason }) => reason === "off-sale",
        ).length;
        findings.push({
            id: "blocked",
            kind: "blocked",
            title: `${mine.unbuyable.length} ${mine.unbuyable.length === 1 ? "pass" : "passes"} cannot be bought right now`,
            detail: offSale
                ? `${offSale} ${offSale === 1 ? "is" : "are"} off sale. Anyone who opens that pass page cannot buy it, so put it back on sale or remove the way players reach it.`
                : "Roblox publishes no price for them, so the purchase prompt has nothing to charge. Set a price or take the offer down.",
        });
    }

    if (own.passScope === "unavailable")
        return [
            ...findings,
            {
                id: "unavailable",
                kind: "clear",
                title: "Roblox did not return your pass list",
                detail: "Nothing can be compared until the list reads. Check the game is public and try again shortly.",
            },
        ];

    if (!mine.prices.length)
        return [
            ...findings,
            {
                id: "nothing-on-sale",
                kind: "entry",
                title: "This game sells nothing yet",
                detail: "There is no on-sale pass with a public price, so there is no price to compare. Add one pass for the perk players ask for most.",
            },
        ];

    const peerLadders = peers
        .map((peer) => ({ peer, ladder: priceLadder(peer) }))
        .filter(({ ladder }) => ladder.prices.length > 0);

    if (!peerLadders.length)
        return [
            ...findings,
            {
                id: "no-peers",
                kind: "clear",
                title: `Your ladder runs ${robux(mine.entry!)} to ${robux(mine.top!)}`,
                detail: "Add a comparison game that sells passes to see where your prices sit against it.",
            },
        ];

    const cheapestPeer = Math.min(
        ...peerLadders.map(({ ladder }) => ladder.entry!),
    );
    if (mine.entry! > cheapestPeer) {
        findings.push({
            id: "entry",
            kind: "entry",
            title: `Your cheapest pass costs ${robux(mine.entry!)}, ${robux(mine.entry! - cheapestPeer)} more than the cheapest one you are comparing against`,
            detail: "The first purchase is the one most players make. A smaller first pass is the usual way to find out whether price is what is stopping them.",
        });
    }

    if (new Set(mine.prices).size === 1 && mine.prices.length > 1) {
        findings.push({
            id: "range",
            kind: "range",
            title: "Every pass you sell is the same price",
            detail: `All ${mine.prices.length} are ${robux(mine.entry!)}. A player who wants more has nothing more to buy, and a player who finds it steep has nothing cheaper.`,
        });
    }

    // A band counts as a gap only when two or more of the comparison games sell
    // in it, so one unusual competitor cannot invent a hole in your pricing.
    const myBands = new Set(mine.prices.map((price) => bandOf(price).id));
    for (const band of BANDS) {
        if (myBands.has(band.id)) continue;
        const selling = peerLadders.filter(({ ladder }) =>
            ladder.prices.some((price) => bandOf(price).id === band.id),
        );
        if (selling.length < 2) continue;
        findings.push({
            id: `gap-${band.id}`,
            kind: "gap",
            title: `Nothing you sell falls in ${band.label} Robux`,
            detail: `${selling.length} of the games you are comparing sell there. Check whether you have a perk that belongs at that price before adding one.`,
        });
    }

    if (!findings.length) {
        findings.push({
            id: "clear",
            kind: "clear",
            title: `Your ladder covers the same ground as the games you compared`,
            detail: `${mine.prices.length} on sale from ${robux(mine.entry!)} to ${robux(mine.top!)}. Price is not the obvious thing to change, so look at your own purchase funnel next.`,
        });
    }
    return findings;
}

const WEIGHT = { critical: 3, severe: 2, moderate: 1 } as const;
const ORDER = { critical: 0, severe: 1, moderate: 2 } as const;
// A check reported as needing review outranks one nobody has looked at: both
// are open work, but one of them is a known problem.
const BY_STATUS = { "needs-review": 0, unverified: 1, pass: 2 } as const;

const finding = (
    check: SecurityCheck,
    status: SecurityStatus,
): SecurityFinding => ({
    check,
    status,
    severity: securitySeverity[check],
    title: securityChecks[check],
    exposure: securityExposure[check],
    remediation: securityRemediation[check],
});

/**
 * Turns the flat review into a queue ordered by what it would cost to be wrong.
 * The score measures how much of the review has been done and reported, not how
 * secure the game is: every answer is the team's own, and a check nobody has
 * looked at scores the same as one that failed.
 */
export function securityPosture(
    report: PrivateGameReading | null,
): SecurityPosture {
    const keys = Object.keys(securityChecks) as SecurityCheck[];
    const findings = keys.map((key) =>
        finding(key, report?.security?.checks[key] ?? "unverified"),
    );
    const sort = (a: SecurityFinding, b: SecurityFinding) =>
        ORDER[a.severity] - ORDER[b.severity] ||
        BY_STATUS[a.status] - BY_STATUS[b.status];
    const earned = findings.reduce(
        (total, item) =>
            total + (item.status === "pass" ? WEIGHT[item.severity] : 0),
        0,
    );
    const possible = findings.reduce(
        (total, item) => total + WEIGHT[item.severity],
        0,
    );
    return {
        score: possible ? Math.round((earned / possible) * 100) : 0,
        reviewedOn: report?.security?.reviewedOn ?? null,
        counts: {
            pass: findings.filter(({ status }) => status === "pass").length,
            needsReview: findings.filter(
                ({ status }) => status === "needs-review",
            ).length,
            unverified: findings.filter(({ status }) => status === "unverified")
                .length,
        },
        open: findings.filter(({ status }) => status !== "pass").sort(sort),
        cleared: findings.filter(({ status }) => status === "pass").sort(sort),
    };
}

export const bandsSold = (prices: number[]) =>
    new Set(prices.map((price) => bandOf(price).id));
