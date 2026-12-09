// View model for /profile/settings.
//
// Phase 2 of docs/frontend-rebuild-plan.md.
//
// `experimentalEnabled` defaults to TRUE when the preference cannot be read,
// and that is deliberate rather than careless: this flag only turns optional
// UI on, so failing open costs someone a feature they can switch off, while
// failing closed silently removes features they had. The `!== false` test is
// what makes "no preference recorded" and "preference says yes" agree.
//
// `familyEnabled` fails the other way, closed, because it gates a module that
// is off until an operator turns it on. A config we cannot read is not consent.

import { isSuperuser } from "@/services/ExperienceService";
import { getFamilyConfig } from "@/services/FamilyService";
import { getUserFeaturePreference } from "@/services/FeaturePreferenceService";
import { Prisma } from "@utils/prisma";
import type { ViewLoader, ViewResult } from "../_types";

type AssetPurchase = Awaited<
    ReturnType<typeof Prisma.assetPurchase.findMany>
>[number];

export type ProfileSettingsViewData = {
    superuser: boolean;
    /** Optional UI; fails open, so an unreadable preference means "on". */
    experimentalEnabled: boolean;
    onboardingIntent: string | null;
    /** A gated module; fails closed, because unreadable config is not consent. */
    familyEnabled: boolean;
    /** Everything this account has bought, newest first. */
    inventoryPurchases: AssetPurchase[];
};

export const load: ViewLoader<ProfileSettingsViewData> = async (
    ctx,
): Promise<ViewResult<ProfileSettingsViewData>> => {
    if (!ctx.session) {
        return {
            kind: "redirect",
            location: "/login/start?next=/profile/settings",
        };
    }
    const userId = ctx.session.user.id;

    const [featurePreference, familyConfig, inventoryPurchases] =
        await Promise.all([
            getUserFeaturePreference(userId).catch(() => ({
                experimentalEnabled: true,
                onboardingIntent: null,
                updatedAt: null,
            })),
            getFamilyConfig().catch(() => null),
            Prisma.assetPurchase
                .findMany({
                    where: { buyerId: userId },
                    orderBy: { createdAt: "desc" },
                    include: {
                        listing: {
                            include: {
                                media: { orderBy: { order: "asc" } },
                                files: true,
                            },
                        },
                    },
                })
                .catch(() => [] as AssetPurchase[]),
        ]);

    return {
        kind: "view",
        envelope: {
            shell: {
                // Profile carries its own section nav and tab bar; the
                // marketing footer repeated the header's destinations a third
                // time.
                chrome: "app",
                title: "Profile settings",
                navActive: "/profile",
                sessionUser: ctx.sessionUser,
                showStaffNav: Boolean(ctx.sessionUser?.staffGuilds?.length),
            },
            data: {
                superuser: isSuperuser(userId),
                experimentalEnabled:
                    featurePreference.experimentalEnabled !== false,
                onboardingIntent: featurePreference.onboardingIntent ?? null,
                familyEnabled: familyConfig
                    ? Boolean(familyConfig.moduleEnabled)
                    : false,
                inventoryPurchases,
            },
        },
    };
};

export default load;
