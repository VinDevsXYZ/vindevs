/**
 * Asset marketplace platform fees.
 *
 * These live in a dependency-free leaf module so that surfaces which only
 * need to *quote* the fee (the Premium page, the seller wizard) can import
 * the same numbers the payout code enforces without pulling the whole
 * marketplace service, and so the quoted number can never drift from the
 * charged one.
 */
export const STANDARD_ASSET_PLATFORM_FEE_PERCENT = 12;
export const PREMIUM_ASSET_PLATFORM_FEE_PERCENT = 8;
