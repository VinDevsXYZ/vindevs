export type StaffDepartmentKey =
    | "moderation"
    | "administration"
    | "scam_investigation"
    | "marketplace"
    | "community_representatives"
    | "admissions_evaluators"
    | "class_hosting";

export type StaffRankKey =
    | "department_leader"
    | "team_leader"
    | "management"
    | "senior"
    | "base"
    | "trial";

export const STAFF_DEPARTMENT_DEFINITIONS = [
    { key: "moderation", label: "Moderation" },
    { key: "administration", label: "Administration" },
    { key: "scam_investigation", label: "Scam Investigation" },
    { key: "marketplace", label: "Marketplace Staff" },
    { key: "community_representatives", label: "Community Representatives" },
    { key: "admissions_evaluators", label: "Admissions Evaluators" },
    { key: "class_hosting", label: "Class Hosting" },
] as const;

export const STAFF_RANK_DEFINITIONS = [
    { key: "department_leader", label: "Department Leader" },
    { key: "team_leader", label: "Team Leader" },
    { key: "management", label: "Management" },
    { key: "senior", label: "Senior" },
    { key: "base", label: "Base" },
    { key: "trial", label: "Trial" },
] as const;

export const STAFF_RANK_ORDER: StaffRankKey[] = [
    "department_leader",
    "team_leader",
    "management",
    "senior",
    "base",
    "trial",
];

export const STAFF_DEPARTMENT_KEYS: StaffDepartmentKey[] =
    STAFF_DEPARTMENT_DEFINITIONS.map((definition) => definition.key);

// Administration is a closed, invite-only department: it never accepts
// public applications, so every careers surface (landing cards, apply form,
// public form API, submissions, form builder) must draw from this list
// instead of STAFF_DEPARTMENT_DEFINITIONS.
export const CLOSED_STAFF_DEPARTMENT_KEYS: readonly StaffDepartmentKey[] = [
    "administration",
    "class_hosting",
];

export const HIRING_STAFF_DEPARTMENT_DEFINITIONS =
    STAFF_DEPARTMENT_DEFINITIONS.filter(
        (definition) =>
            !CLOSED_STAFF_DEPARTMENT_KEYS.includes(definition.key),
    );

export const HIRING_STAFF_DEPARTMENT_KEYS: StaffDepartmentKey[] =
    HIRING_STAFF_DEPARTMENT_DEFINITIONS.map((definition) => definition.key);

export const isHiringStaffDepartment = (key: StaffDepartmentKey): boolean =>
    !CLOSED_STAFF_DEPARTMENT_KEYS.includes(key);

export const STAFF_RANK_KEYS: StaffRankKey[] = STAFF_RANK_DEFINITIONS.map(
    (definition) => definition.key
);
