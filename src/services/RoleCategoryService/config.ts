export type GuildRoleCategoryConfig = {
    key: string;
    label: string;
    separatorName: string;
    separatorRoleId?: string;
    roleIds: string[];
    onboardingRoleIds: string[];
    assignSeparator?: boolean;
};

const uniqueRoleIds = (values: unknown) =>
    Array.from(
        new Set(
            (Array.isArray(values) ? values : [])
                .filter((value): value is string => typeof value === "string")
                .map((value) => value.trim())
                .filter(Boolean)
        )
    );

export const normalizeRoleCategories = (
    value: unknown
): GuildRoleCategoryConfig[] => {
    if (typeof value === "string") {
        try {
            return normalizeRoleCategories(JSON.parse(value));
        } catch {
            return [];
        }
    }
    if (!Array.isArray(value)) return [];

    return value.flatMap((entry, index) => {
        if (!entry || typeof entry !== "object") return [];
        const input = entry as Record<string, unknown>;
        const label =
            typeof input.label === "string" ? input.label.trim().slice(0, 80) : "";
        if (!label) return [];

        const keyCandidate =
            typeof input.key === "string" ? input.key.trim().toLowerCase() : "";
        const key =
            keyCandidate.replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") ||
            `category-${index + 1}`;
        const onboardingRoleIds = uniqueRoleIds(input.onboardingRoleIds);
        const roleIds = uniqueRoleIds([
            ...uniqueRoleIds(input.roleIds),
            ...onboardingRoleIds,
        ]);
        const separatorRoleId =
            typeof input.separatorRoleId === "string" &&
            input.separatorRoleId.trim().length
                ? input.separatorRoleId.trim()
                : undefined;
        const separatorName =
            typeof input.separatorName === "string" &&
            input.separatorName.trim().length
                ? input.separatorName.trim().slice(0, 100)
                : `<< ${label.toUpperCase()} >>`;

        return [
            {
                key,
                label,
                separatorName,
                separatorRoleId,
                roleIds,
                onboardingRoleIds,
                assignSeparator: input.assignSeparator !== false,
            },
        ];
    });
};

export const resolveCategoryRoleChanges = (
    categories: GuildRoleCategoryConfig[],
    currentRoleIds: Iterable<string>
) => {
    const projectedRoles = new Set(currentRoleIds);
    const rolesToAdd = new Set<string>();
    const rolesToRemove = new Set<string>();

    for (const category of categories) {
        for (const roleId of category.onboardingRoleIds) {
            if (!projectedRoles.has(roleId)) {
                projectedRoles.add(roleId);
                rolesToAdd.add(roleId);
            }
        }
    }

    for (const category of categories) {
        if (!category.separatorRoleId || category.assignSeparator === false) {
            continue;
        }

        const hasCategoryRole = category.roleIds.some((roleId) =>
            projectedRoles.has(roleId)
        );
        if (hasCategoryRole) {
            if (!projectedRoles.has(category.separatorRoleId)) {
                rolesToAdd.add(category.separatorRoleId);
            }
            rolesToRemove.delete(category.separatorRoleId);
        } else if (projectedRoles.has(category.separatorRoleId)) {
            rolesToRemove.add(category.separatorRoleId);
            rolesToAdd.delete(category.separatorRoleId);
        }
    }

    return {
        rolesToAdd: Array.from(rolesToAdd),
        rolesToRemove: Array.from(rolesToRemove),
    };
};
