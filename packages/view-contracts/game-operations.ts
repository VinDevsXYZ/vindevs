export const gameImportLimits = {
    peers: 3,
    referenceLength: 300,
} as const;

export type GameImport = {
    experience: string;
};

export type GamePassReading = {
    id: string;
    name: string;
    price: number | null;
    onSale: boolean | null;
};

export type ExperienceReading = {
    reference: string;
    universeId: string;
    placeId: string;
    name: string;
    creator: string | null;
    playing: number | null;
    visits: number | null;
    favorites: number | null;
    updatedAt: string | null;
    passes: GamePassReading[];
    /**
     * `catalog` means every pass Roblox lists for the game was read, so counts
     * and the price ladder are complete. `partial` means the list was longer
     * than we page through, so a gap in the ladder may be a gap in the reading
     * rather than a gap in the pricing. `unavailable` means Roblox served no
     * list at all, and nothing about this game's pricing can be concluded.
     */
    passScope: "catalog" | "partial" | "unavailable";
};

export type FailedExperienceReading = { reference: string; error: string };

export type GameOperationsReading = {
    checkedAt: string;
    games: (ExperienceReading | FailedExperienceReading)[];
};

/**
 * Roblox publishes a game's passes and their prices, but not its sales. Every
 * number here is therefore about what a player is able to buy and at what
 * price, never about what anyone actually bought. Sales belong to the imported
 * private report, which is the owner's own data.
 */
export type PriceLadder = {
    /** On-sale, publicly priced passes, cheapest first. */
    prices: number[];
    entry: number | null;
    median: number | null;
    top: number | null;
    /** Passes that exist but cannot currently be bought. */
    unbuyable: { id: string; name: string; reason: "off-sale" | "no-price" }[];
};

export type PriceFinding = {
    id: string;
    /** `blocked` is a sale the game cannot currently take. */
    kind: "blocked" | "entry" | "range" | "gap" | "clear";
    title: string;
    detail: string;
};

export const securityChecks = {
    validateServerActions:
        "The server checks requests that change player progress or rewards",
    limitRepeatedActions: "The server limits how often those actions can run",
    verifyPassOwnership:
        "The server checks pass ownership before granting perks",
    monitorIncidents: "The team has tested where security alerts go",
} as const;

export type SecurityCheck = keyof typeof securityChecks;
export type SecurityStatus = "pass" | "needs-review" | "unverified";

/**
 * Severity is a property of the check, not of the answer: failing to verify
 * pass ownership is a worse day than not having tested your alerting, however
 * each was reported. Ordering findings by this is what makes the review a queue
 * of work rather than a flat checklist.
 */
export const securitySeverity: Record<
    SecurityCheck,
    "critical" | "severe" | "moderate"
> = {
    verifyPassOwnership: "critical",
    validateServerActions: "critical",
    limitRepeatedActions: "severe",
    monitorIncidents: "moderate",
};

export const securityExposure: Record<SecurityCheck, string> = {
    validateServerActions:
        "A client that fakes a progress or reward request is believed, so anyone can grant themselves anything the server does not re-check.",
    limitRepeatedActions:
        "A valid action replayed in a loop still counts every time, which drains limited rewards and can take servers down.",
    verifyPassOwnership:
        "Perks can be claimed without the purchase, so the pass stops being worth buying and refunds follow.",
    monitorIncidents:
        "An incident runs for as long as it takes someone to notice by hand, because no alert reaches a person who can act.",
};

export const securityRemediation: Record<SecurityCheck, string> = {
    validateServerActions:
        "Re-check every progress or reward change on the server against its own copy of player state, and ignore amounts sent by the client.",
    limitRepeatedActions:
        "Put a per-player rate limit and a cooldown on each action that grants or spends, on the server.",
    verifyPassOwnership:
        "Call UserOwnsGamePassAsync on the server before granting, and grant again on rejoin rather than once at purchase.",
    monitorIncidents:
        "Send security events somewhere a person reads, then trigger one on purpose and confirm it arrives.",
};

export type SecurityFinding = {
    check: SecurityCheck;
    status: SecurityStatus;
    severity: "critical" | "severe" | "moderate";
    title: string;
    exposure: string;
    remediation: string;
};

export type SecurityPosture = {
    /**
     * 0-100 coverage, weighted by severity. This scores how much of the review
     * has been done and reported, not how secure the game is: every answer is
     * the team's own, and an unverified check is counted as not done.
     */
    score: number;
    reviewedOn: string | null;
    counts: { pass: number; needsReview: number; unverified: number };
    open: SecurityFinding[];
    cleared: SecurityFinding[];
};

export type PrivateGameReading = {
    universeId: string;
    startDate: string;
    endDate: string;
    activePlayers?: number;
    payingPlayers?: number;
    earnedRobux?: number;
    nextDay?: { newPlayers: number; returned: number };
    firstSession?: { joined: number; firstAction: number; firstReward: number };
    passFunnel?: {
        passId: string;
        shown: number;
        prompted: number;
        purchased: number;
    }[];
    security?: {
        reviewedOn: string;
        checks: Partial<Record<SecurityCheck, SecurityStatus>>;
    };
};
