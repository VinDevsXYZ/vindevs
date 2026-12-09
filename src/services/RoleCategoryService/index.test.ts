import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
    normalizeRoleCategories,
    resolveCategoryRoleChanges,
} from "./config";

describe("role category configuration", () => {
    test("normalizes expandable categories and includes onboarding roles", () => {
        assert.deepEqual(
            normalizeRoleCategories([
                {
                    key: "skill roles",
                    label: "Skill Roles",
                    roleIds: ["designer", "designer"],
                    onboardingRoleIds: ["member", "designer"],
                },
            ]),
            [
                {
                    key: "skill-roles",
                    label: "Skill Roles",
                    separatorName: "<< SKILL ROLES >>",
                    separatorRoleId: undefined,
                    roleIds: ["designer", "member"],
                    onboardingRoleIds: ["member", "designer"],
                    assignSeparator: true,
                },
            ]
        );
    });

    test("assigns all onboarding roles and their category separators", () => {
        const categories = normalizeRoleCategories([
            {
                key: "level",
                label: "Level Roles",
                separatorRoleId: "level-separator",
                roleIds: ["member", "veteran"],
                onboardingRoleIds: ["member", "newcomer"],
            },
            {
                key: "misc",
                label: "Misc",
                separatorRoleId: "misc-separator",
                roleIds: ["announcements"],
                onboardingRoleIds: ["announcements"],
            },
        ]);

        assert.deepEqual(resolveCategoryRoleChanges(categories, ["everyone"]), {
            rolesToAdd: [
                "member",
                "newcomer",
                "announcements",
                "level-separator",
                "misc-separator",
            ],
            rolesToRemove: [],
        });
    });

    test("removes a stale separator when the member has no category role", () => {
        const categories = normalizeRoleCategories([
            {
                key: "staff",
                label: "Staff Roles",
                separatorRoleId: "staff-separator",
                roleIds: ["moderator"],
                onboardingRoleIds: [],
            },
        ]);

        assert.deepEqual(
            resolveCategoryRoleChanges(categories, [
                "everyone",
                "staff-separator",
            ]),
            {
                rolesToAdd: [],
                rolesToRemove: ["staff-separator"],
            }
        );
    });
});
