// View model for /verify — onboarding, then linking a Roblox account.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// A visitor gets `signedIn: false` and nothing else. The old page rendered a
// sign-in panel and skipped the three reads; the discriminated union is the
// same decision said once, so a surface cannot accidentally render the flow
// with empty state in it.
//
// Every default below is the one the page already shipped. They are the copy a
// reader sees whenever the CMS guide is missing or its read fails, which is why
// they live beside the read rather than in a template.

import { getUserFeaturePreference } from "@/services/FeaturePreferenceService";
import { hasAcceptedMarketplaceTerms } from "@/services/MarketplaceService/userData";
import { loadVerificationGuide } from "@/services/VerificationGuideService";
import type { VerifyViewData } from "@contracts/verify";
import type { ViewContext, ViewResult } from "../_types";

const CREATOR_FALLBACK = {
    description:
        "Creator path selected. We prioritize publishing tools and seller onboarding.",
    quickGuide: [
        "Complete your profile and link Roblox.",
        "Build your portfolio and publish your first listing.",
        "Use clear payment and delivery terms in every post.",
    ].join("\n"),
    actions: [
        { label: "Create listing", href: "/marketplace/create" },
        { label: "Sell assets", href: "/marketplace/assets/create" },
        { label: "Open portfolio builder", href: "/portfolios/create" },
    ],
};

const BUYER_FALLBACK = {
    description:
        "Buyer path selected. We prioritize discovery and safer hiring flows.",
    quickGuide: [
        "Browse creators and compare delivery/payment terms.",
        "Use protected deal rooms for important transactions.",
        "Keep updates and files in one room for dispute safety.",
    ].join("\n"),
    actions: [
        { label: "Browse creators", href: "/marketplace" },
        { label: "Browse assets", href: "/marketplace/assets" },
        { label: "Open support", href: "/tickets" },
    ],
};

const BOTH_FALLBACK = {
    description:
        "Both path selected. You can switch between creator and buyer workflows.",
    quickGuide: [
        "Set up your profile and portfolio first.",
        "Use filters to discover work and talent quickly.",
        "Accept terms before posting to unlock publishing.",
    ].join("\n"),
    actions: [
        { label: "Open marketplace", href: "/marketplace" },
        { label: "Create listing", href: "/marketplace/create" },
        { label: "Browse creators", href: "/portfolios" },
    ],
};

export const load = async (
    ctx: ViewContext,
): Promise<ViewResult<VerifyViewData>> => {
    const shell = {
        title: "Account Verification",
        navActive: "/verify",
        sessionUser: ctx.sessionUser,
        showStaffNav: ctx.showStaffNav,
    };

    if (!ctx.session)
        return {
            kind: "view",
            envelope: { shell, data: { signedIn: false } },
        };

    const userId = ctx.session.user.id;
    const [featurePreference, guide, termsAccepted] = await Promise.all([
        getUserFeaturePreference(userId).catch(() => ({
            experimentalEnabled: true,
            onboardingIntent: null,
            updatedAt: null,
        })),
        loadVerificationGuide().catch(() => null),
        hasAcceptedMarketplaceTerms(userId).catch(() => false),
    ]);

    return {
        kind: "view",
        envelope: {
            shell,
            data: {
                signedIn: true,
                onboardingIntent: featurePreference.onboardingIntent ?? null,
                termsAccepted,
                onboarding: {
                    title:
                        guide?.onboardingTitle ??
                        "Choose your path and complete onboarding",
                    description:
                        guide?.onboardingDescription ??
                        "Select the role flow you want VinDevs to prioritize.",
                    termsLabel:
                        guide?.onboardingTermsLabel ??
                        "I agree to the marketplace and escrow policy terms.",
                    termsUrl:
                        guide?.onboardingTermsUrl ?? "/legal/terms#marketplace",
                    // Only an explicit false turns the requirement off, so a
                    // guide row that simply omits the field still requires it.
                    termsRequired: guide?.onboardingTermsRequired !== false,
                    paths: {
                        creator: guide?.creatorPath ?? CREATOR_FALLBACK,
                        buyer: guide?.buyerPath ?? BUYER_FALLBACK,
                        both: guide?.bothPath ?? BOTH_FALLBACK,
                    },
                },
            },
        },
    };
};

export default load;
