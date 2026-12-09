/**
 * /verify — onboarding, then linking a Roblox account.
 *
 * The whole page is the signed-in flow, so a visitor gets `signedIn: false`
 * and nothing else: no onboarding copy, no terms state, no path config. There
 * is nothing secret in that config, but a view model that carried it anyway
 * would be describing a flow the reader cannot start.
 */

export type VerifyPathAction = { label: string; href: string };

export type VerifyPath = {
    description: string;
    /** Newline-separated steps, rendered as a list by the surface. */
    quickGuide: string;
    actions: VerifyPathAction[];
};

export type VerifyOnboardingConfig = {
    title: string;
    description: string;
    termsLabel: string;
    termsUrl: string;
    termsRequired: boolean;
    paths: { creator: VerifyPath; buyer: VerifyPath; both: VerifyPath };
};

export type VerifyViewData =
    | { signedIn: false }
    | {
          signedIn: true;
          /** "creator" | "buyer" | "both", or null before a choice is made. */
          onboardingIntent: string | null;
          termsAccepted: boolean;
          onboarding: VerifyOnboardingConfig;
      };
