export const MIDDLEMAN_PLATFORM_FEE_PERCENT = 8;
export const MIDDLEMAN_HOLD_DAYS = 7;
export const MIDDLEMAN_MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export const formatUsd = (value: number | null | undefined) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return "Not set";
    return `$${value.toFixed(2)}`;
};

export const calculatePlatformFeeUsd = (baseAmountUsd: number) =>
    Number(
        ((Math.max(0, baseAmountUsd) * MIDDLEMAN_PLATFORM_FEE_PERCENT) / 100).toFixed(2)
    );

export const calculateTotalChargeUsd = (baseAmountUsd: number) =>
    Number((Math.max(0, baseAmountUsd) + calculatePlatformFeeUsd(baseAmountUsd)).toFixed(2));

export const buildPolicySummaryLine = () =>
    `Policy: ${MIDDLEMAN_HOLD_DAYS}-day hold after delivery approval. ${MIDDLEMAN_PLATFORM_FEE_PERCENT}% platform fee applies to protected checkouts.`;

export const buildPolicyLines = () => [
    `VinDevs keeps protected funds on hold for ${MIDDLEMAN_HOLD_DAYS} days after delivery is marked complete.`,
    `${MIDDLEMAN_PLATFORM_FEE_PERCENT}% platform fee is charged on protected checkouts.`,
    "Refunds can be requested during hold if delivery is missing or materially different from agreed scope.",
    "Disputes are escalated into resolution tickets for staff verification.",
];

export const buildPaymentFlowLines = ({
    baseAmountUsd,
}: {
    baseAmountUsd: number;
}) => {
    const feeUsd = calculatePlatformFeeUsd(baseAmountUsd);
    const totalUsd = calculateTotalChargeUsd(baseAmountUsd);
    return [
        `Client charge requested: ${formatUsd(totalUsd)} (base ${formatUsd(baseAmountUsd)} + ${MIDDLEMAN_PLATFORM_FEE_PERCENT}% fee ${formatUsd(feeUsd)}).`,
        `Funds stay held for ${MIDDLEMAN_HOLD_DAYS} days after confirmed delivery unless refunded/disputed.`,
    ];
};

// ---------------------------------------------------------------------------
// Managed projects (VinDevs Teams)
//
// A managed project is scoped, staffed, and run by VinDevs, so it carries a
// higher fee than a self-serve protected deal. The self-serve rate above is
// deliberately untouched: the two rates coexist and a project is charged one or
// the other, never both. The managed rate must be disclosed on the proposal.
// ---------------------------------------------------------------------------

export const MANAGED_PROJECT_FEE_PERCENT = 15;

export const calculateManagedFeeUsd = (baseAmountUsd: number) =>
    Number(
        ((Math.max(0, baseAmountUsd) * MANAGED_PROJECT_FEE_PERCENT) / 100).toFixed(2)
    );

export const calculateManagedTotalChargeUsd = (baseAmountUsd: number) =>
    Number((Math.max(0, baseAmountUsd) + calculateManagedFeeUsd(baseAmountUsd)).toFixed(2));

export const buildManagedFeeDisclosureLine = (baseAmountUsd?: number) => {
    if (typeof baseAmountUsd !== "number" || !Number.isFinite(baseAmountUsd)) {
        return `A ${MANAGED_PROJECT_FEE_PERCENT}% managed project fee covers scoping, staffing, and delivery oversight. It replaces the self-serve platform fee.`;
    }
    const feeUsd = calculateManagedFeeUsd(baseAmountUsd);
    const totalUsd = calculateManagedTotalChargeUsd(baseAmountUsd);
    return `Project total ${formatUsd(totalUsd)}: ${formatUsd(baseAmountUsd)} of work plus a ${MANAGED_PROJECT_FEE_PERCENT}% managed project fee of ${formatUsd(feeUsd)}. No other charge applies.`;
};

// Every line here is a promise to a buyer about their money, so each one has to
// describe what the code actually does. Per-milestone funding does NOT exist: a
// case is funded once (`fundedAt`) and released after the hold window, so this
// list must never claim milestones are funded or released individually.
export const buildManagedPolicyLines = (baseAmountUsd?: number) => [
    buildManagedFeeDisclosureLine(baseAmountUsd),
    `The managed fee replaces the ${MIDDLEMAN_PLATFORM_FEE_PERCENT}% self-serve platform fee. You are never charged both.`,
    `Funds stay protected for ${MIDDLEMAN_HOLD_DAYS} days after delivery is approved.`,
    "Milestones are agreed before funding and tracked in the deal room, so scope and progress stay on the record.",
];

// ---------------------------------------------------------------------------
// Which rate a given case is charged at
//
// A case carries `managedFeePercent` only when it came from a managed VinDevs
// Teams proposal, where the buyer was shown the managed total before accepting.
// Everything else is charged the self-serve rate. Resolution is deliberately in
// memory off an already-loaded record: `where { managedFeePercent: null }` does
// not match rows written before the column existed, so filtering on it would
// silently exclude every legacy case.
// ---------------------------------------------------------------------------

export const resolveCaseFeePercent = (
    caseRecord: { managedFeePercent?: number | null } | null | undefined,
): number => {
    const raw = caseRecord?.managedFeePercent;
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
        return raw;
    }
    return MIDDLEMAN_PLATFORM_FEE_PERCENT;
};

/** Same arithmetic as `calculatePlatformFeeUsd`, at an explicit rate. */
export const calculateFeeUsdAtPercent = (
    baseAmountUsd: number,
    feePercent: number,
) =>
    Number(
        ((Math.max(0, baseAmountUsd) * Math.max(0, feePercent)) / 100).toFixed(2)
    );

export const calculateTotalChargeUsdAtPercent = (
    baseAmountUsd: number,
    feePercent: number,
) =>
    Number(
        (
            Math.max(0, baseAmountUsd) +
            calculateFeeUsdAtPercent(baseAmountUsd, feePercent)
        ).toFixed(2)
    );

/** Buyer-facing name for a rate, so a managed charge is never called a platform fee. */
export const feeLabelForPercent = (feePercent: number) =>
    feePercent === MIDDLEMAN_PLATFORM_FEE_PERCENT
        ? "platform fee"
        : "managed project fee";
