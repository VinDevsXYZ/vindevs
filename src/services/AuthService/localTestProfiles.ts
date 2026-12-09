import type { Request } from "express";
import Configuration from "@/Configuration";
import {
    STAFF_DEPARTMENT_DEFINITIONS,
    STAFF_DEPARTMENT_KEYS,
    STAFF_RANK_DEFINITIONS,
    STAFF_RANK_KEYS,
    type StaffDepartmentKey,
    type StaffRankKey,
} from "@/services/StaffService/definitions";
import type {
    StaffAccessSnapshot,
    StaffDepartmentSummary,
} from "@/services/StaffService/permissions";

/**
 * Local testing mode profiles. When LOCAL_TEST_DISABLE_AUTH is on, the
 * auto-created session can impersonate different perspectives so flows can
 * be exercised end-to-end from both sides of a transaction:
 *
 *  - visitor   , no session at all (logged-out browsing)
 *  - creator   , a plain user who sells (portfolios, assets, posts)
 *  - buyer     , a plain user who purchases
 *  - both      , one user acting as creator AND buyer
 *  - staff     , a non-superuser staff member of selected department(s)
 *  - superuser , the original "Local Tester" superuser (default)
 *
 * The active profile is picked via the vindevs_test_profile cookie, which
 * the /__local-test/switch endpoint (and the floating switcher widget)
 * writes. Everything here is inert unless testing mode is enabled.
 */

export type LocalTestProfileKey =
    | "superuser"
    | "visitor"
    | "creator"
    | "buyer"
    | "both"
    | "premium"
    | "staff";

/**
 * Public tester environments may only use these synthetic identities. This is
 * deliberately separate from the broader local-development catalog below:
 * staff and superuser profiles must never be selectable from an internet-
 * reachable test instance.
 */
export const TESTER_SAFE_LOCAL_PROFILE_KEYS = [
    "visitor",
    "creator",
    "buyer",
    "both",
    "premium",
] as const satisfies readonly LocalTestProfileKey[];

const safeProfilesOnly = () =>
    /^(1|true|yes|on)$/i.test(
        process.env.LOCAL_TEST_SAFE_PROFILES_ONLY?.trim() ?? "",
    );

export const isTesterSafeLocalProfile = (
    value: LocalTestProfileKey,
): value is (typeof TESTER_SAFE_LOCAL_PROFILE_KEYS)[number] =>
    (TESTER_SAFE_LOCAL_PROFILE_KEYS as readonly LocalTestProfileKey[]).includes(
        value,
    );

const isProfileAllowedInCurrentMode = (value: LocalTestProfileKey) =>
    !safeProfilesOnly() || isTesterSafeLocalProfile(value);

export type ActiveLocalTestProfile = {
    key: LocalTestProfileKey;
    departments: StaffDepartmentKey[];
    rank: StaffRankKey;
};

export const LOCAL_TEST_PROFILE_COOKIE = "vindevs_test_profile";

const DEFAULT_STAFF_RANK: StaffRankKey = "base";

// Synthetic snowflake-style ids far outside any real user range so each
// profile accumulates its own portfolios/posts/purchases in the local DB.
const PROFILE_USER_IDS: Record<
    Exclude<LocalTestProfileKey, "visitor" | "superuser">,
    string
> = {
    creator: "990000000000000001",
    buyer: "990000000000000002",
    both: "990000000000000003",
    staff: "990000000000000004",
    premium: "990000000000000005",
};

/**
 * Premium-gated surfaces (shortlist/bookmarks, focus mode, decorations) were
 * previously untestable locally: premium is read from UserProfile, and the
 * seeder that could write it refuses to run while a dev server holds the VinDB
 * shards. This grants premium to the "premium" profile's synthetic id only,
 * and only while local testing mode is on. It is keyed on the id rather than
 * the request so it works from every call site that only has a userId.
 *
 * It cannot fire in production: isLocalTestModeEnabled() requires
 * LOCAL_TEST_DISABLE_AUTH, and the id sits outside any real Discord range.
 */
export const isLocalTestPremiumUserId = (
    userId: string | null | undefined,
): boolean =>
    !!userId &&
    isLocalTestModeEnabled() &&
    userId === PROFILE_USER_IDS.premium;

export const LOCAL_TEST_PROFILE_CATALOG: Array<{
    key: LocalTestProfileKey;
    label: string;
    description: string;
}> = [
    {
        key: "superuser",
        label: "Superuser",
        description: "Original Local Tester with full superuser access.",
    },
    {
        key: "visitor",
        label: "Non-user",
        description: "Logged out. Public pages, login CTAs, no session.",
    },
    {
        key: "creator",
        label: "Creator",
        description: "Regular user selling assets, posts and portfolios.",
    },
    {
        key: "buyer",
        label: "Buyer",
        description: "Regular user browsing and purchasing.",
    },
    {
        key: "both",
        label: "Creator + Buyer",
        description: "One regular user acting on both sides.",
    },
    {
        key: "premium",
        label: "Premium buyer",
        description:
            "Regular buyer with an active premium subscription. Use for the shortlist and other premium-gated surfaces.",
    },
    {
        key: "staff",
        label: "Staff",
        description: "Non-superuser staff in the selected department(s).",
    },
];

const isProfileKey = (value: string): value is LocalTestProfileKey =>
    LOCAL_TEST_PROFILE_CATALOG.some((entry) => entry.key === value);

const isDepartmentKey = (value: string): value is StaffDepartmentKey =>
    (STAFF_DEPARTMENT_KEYS as string[]).includes(value);

const isRankKey = (value: string): value is StaffRankKey =>
    (STAFF_RANK_KEYS as string[]).includes(value);

export const isLocalTestModeEnabled = () =>
    process.env.NODE_ENV === "development" &&
    /^(1|true|yes|on)$/i.test(process.env.LOCAL_TEST_DISABLE_AUTH ?? "");

const readCookieValue = (req: Request, name: string) => {
    if (!req.headers.cookie) return null;
    for (const part of req.headers.cookie.split(";")) {
        const separator = part.indexOf("=");
        if (separator < 0) continue;
        if (part.slice(0, separator).trim() !== name) continue;
        try {
            return decodeURIComponent(part.slice(separator + 1).trim());
        } catch {
            return part.slice(separator + 1).trim();
        }
    }
    return null;
};

export const parseDepartmentList = (
    value: string | null | undefined,
): StaffDepartmentKey[] => {
    if (!value) return [];
    const seen = new Set<StaffDepartmentKey>();
    for (const raw of value.split(/[\s,+]+/)) {
        const key = raw.trim().toLowerCase();
        if (key && isDepartmentKey(key)) seen.add(key);
    }
    return Array.from(seen);
};

// Cookie format: "<profile>" or "staff:<dept+dept>:<rank>".
export const serializeLocalTestProfile = (profile: ActiveLocalTestProfile) =>
    profile.key === "staff"
        ? `staff:${profile.departments.join("+")}:${profile.rank}`
        : profile.key;

export const resolveActiveLocalTestProfile = (
    req: Request,
): ActiveLocalTestProfile => {
    const fallback: ActiveLocalTestProfile = {
        key: safeProfilesOnly() ? "visitor" : "superuser",
        departments: [],
        rank: DEFAULT_STAFF_RANK,
    };
    const raw = readCookieValue(req, LOCAL_TEST_PROFILE_COOKIE);
    if (!raw) return fallback;

    const [rawKey, rawDepartments, rawRank] = raw.split(":");
    const key = rawKey?.trim().toLowerCase() ?? "";
    if (!isProfileKey(key) || !isProfileAllowedInCurrentMode(key)) {
        return fallback;
    }
    if (key !== "staff") {
        return { key, departments: [], rank: DEFAULT_STAFF_RANK };
    }

    const departments = parseDepartmentList(rawDepartments);
    const rank =
        rawRank && isRankKey(rawRank.trim().toLowerCase())
            ? (rawRank.trim().toLowerCase() as StaffRankKey)
            : DEFAULT_STAFF_RANK;
    return {
        key: "staff",
        // Staff with nothing picked means "staff everywhere", the widget
        // normally always sends an explicit selection.
        departments: departments.length
            ? departments
            : [...STAFF_DEPARTMENT_KEYS],
        rank,
    };
};

// Validates a requested switch (query params from /__local-test/switch).
export const normalizeLocalTestProfileSelection = (
    rawKey: unknown,
    rawDepartments: unknown,
    rawRank: unknown,
): ActiveLocalTestProfile | null => {
    const key =
        typeof rawKey === "string" ? rawKey.trim().toLowerCase() : "";
    if (!isProfileKey(key) || !isProfileAllowedInCurrentMode(key)) return null;
    if (key !== "staff") {
        return { key, departments: [], rank: DEFAULT_STAFF_RANK };
    }
    const departments = parseDepartmentList(
        typeof rawDepartments === "string" ? rawDepartments : null,
    );
    const rank =
        typeof rawRank === "string" && isRankKey(rawRank.trim().toLowerCase())
            ? (rawRank.trim().toLowerCase() as StaffRankKey)
            : DEFAULT_STAFF_RANK;
    return {
        key: "staff",
        departments: departments.length
            ? departments
            : [...STAFF_DEPARTMENT_KEYS],
        rank,
    };
};

export const localTestUserIdForProfile = (profile: ActiveLocalTestProfile) => {
    if (profile.key === "visitor") return null;
    if (profile.key === "superuser") {
        return (
            process.env.LOCAL_TEST_USER_ID?.trim() ||
            Configuration.discordApp.superusers[0] ||
            "990000000000000000"
        );
    }
    return PROFILE_USER_IDS[profile.key];
};

export const localTestUsernameForProfile = (
    profile: ActiveLocalTestProfile,
) => {
    switch (profile.key) {
        case "superuser":
            return process.env.LOCAL_TEST_USERNAME?.trim() || "Local Tester";
        case "creator":
            return "Test Creator";
        case "buyer":
            return "Test Buyer";
        case "both":
            return "Test Creator-Buyer";
        case "premium":
            return "Test Premium Buyer";
        case "staff":
            return "Test Staff";
        default:
            return "Local Tester";
    }
};

const departmentLabel = (key: StaffDepartmentKey) =>
    STAFF_DEPARTMENT_DEFINITIONS.find((entry) => entry.key === key)?.label ??
    key;

const rankLabel = (key: StaffRankKey) =>
    STAFF_RANK_DEFINITIONS.find((entry) => entry.key === key)?.label ?? key;

const buildStaffDepartments = (
    profile: ActiveLocalTestProfile,
): StaffDepartmentSummary[] =>
    profile.departments.map((key) => ({
        key,
        label: departmentLabel(key),
        rank: profile.rank,
        rankLabel: rankLabel(profile.rank),
        source: "native" as const,
        guildId: null,
    }));

export const buildLocalTestStaffAccess = (
    profile: ActiveLocalTestProfile,
    userId: string,
): StaffAccessSnapshot => {
    if (profile.key === "superuser") {
        return {
            userId,
            isSuperuser: true,
            source: "superuser",
            departments: [],
        };
    }
    if (profile.key === "staff") {
        return {
            userId,
            isSuperuser: false,
            source: "native",
            departments: buildStaffDepartments(profile),
        };
    }
    return { userId, isSuperuser: false, source: "none", departments: [] };
};

// Embedded in the session's accessToken so a cookie/profile change is
// detected and the stale test session replaced. The bare token stays
// "local-test-access" so pre-existing superuser test sessions remain valid.
export const localTestAccessTokenForProfile = (
    profile: ActiveLocalTestProfile,
) =>
    profile.key === "superuser"
        ? "local-test-access"
        : `local-test-access:${serializeLocalTestProfile(profile)}`;

export const isLocalTestSessionToken = (
    accessToken: string | null | undefined,
) => Boolean(accessToken?.startsWith("local-test-access"));

/**
 * Roblox linking is a real-network trust gate ("verify before posting /
 * selling / building"). Synthetic testing sessions have no real Roblox
 * account to link, so every local or tester-program session, regardless of
 * profile (creator, buyer, both, staff, superuser), is allowed to bypass the
 * requirement and exercise the full publish/sell/build flow end-to-end.
 *
 * Inert outside testing mode: the bypass requires BOTH that testing mode is
 * active AND that the caller holds an auto-created local-test session token,
 * which is only ever minted by createLocalTestSession under testing mode. A
 * real login can never satisfy this.
 */
export const shouldBypassRobloxVerification = (
    session: { accessToken?: string | null } | null | undefined,
): boolean =>
    isLocalTestModeEnabled() &&
    isLocalTestSessionToken(session?.accessToken ?? null);

/**
 * Staff-guard override. Guards (staffGuard, sessionContext refresh, staff
 * APIs) resolve access snapshots fresh from the DB by user id, which knows
 * nothing about the synthetic staff profile, this override, synced from
 * the profile cookie on every request, is their source of truth for the
 * test staff user. Cleared whenever a non-staff profile is active.
 */
let activeStaffSelection: {
    departments: StaffDepartmentKey[];
    rank: StaffRankKey;
} | null = null;

export const syncLocalTestStaffOverride = (
    profile: ActiveLocalTestProfile,
) => {
    activeStaffSelection =
        profile.key === "staff"
            ? { departments: profile.departments, rank: profile.rank }
            : null;
};

export const resolveLocalTestAccessOverride = (
    userId: string,
): StaffAccessSnapshot | null => {
    if (!isLocalTestModeEnabled()) return null;
    if (userId !== PROFILE_USER_IDS.staff || !activeStaffSelection) {
        return null;
    }
    return buildLocalTestStaffAccess(
        {
            key: "staff",
            departments: activeStaffSelection.departments,
            rank: activeStaffSelection.rank,
        },
        userId,
    );
};

export const localTestSwitcherStatePayload = (
    profile: ActiveLocalTestProfile,
) => ({
    enabled: true,
    profile: {
        key: profile.key,
        departments: profile.departments,
        rank: profile.rank,
    },
    catalog: {
        profiles: safeProfilesOnly()
            ? LOCAL_TEST_PROFILE_CATALOG.filter((entry) =>
                  isTesterSafeLocalProfile(entry.key),
              )
            : LOCAL_TEST_PROFILE_CATALOG,
        departments: safeProfilesOnly()
            ? []
            : STAFF_DEPARTMENT_DEFINITIONS.map((entry) => ({
                  key: entry.key,
                  label: entry.label,
              })),
        ranks: safeProfilesOnly()
            ? []
            : STAFF_RANK_DEFINITIONS.map((entry) => ({
                  key: entry.key,
                  label: entry.label,
              })),
    },
});

/**
 * Floating profile switcher injected into every rendered page while testing
 * mode is on. Self-contained (inline styles + script, state fetched from
 * /__local-test/state) so it works on any page without design-system deps.
 */
export const renderLocalTestSwitcher = () => {
    if (
        !isLocalTestModeEnabled() ||
        /^(1|true|yes|on)$/i.test(process.env.TESTER_PROGRAM_MODE?.trim() ?? "")
    ) {
        return "";
    }
    return `
        <div id="vd-testmode" hidden>
            <style>
                #vd-testmode { position: fixed; left: 14px; bottom: 14px; z-index: 100000; font: 12px/1.45 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif; color: #e6e9ef; }
                #vd-testmode * { box-sizing: border-box; }
                #vd-testmode .vd-tm-chip { display: inline-flex; align-items: center; gap: 7px; padding: 7px 12px; border-radius: var(--ds-radius-sm, 3px); border: 1px solid rgba(90, 140, 255, 0.45); background: rgba(16, 19, 26, 0.92); cursor: pointer; font-weight: 600; letter-spacing: 0.01em; box-shadow: 0 6px 18px rgba(0, 0, 0, 0.35); backdrop-filter: blur(6px); }
                #vd-testmode .vd-tm-chip:hover { border-color: rgba(120, 165, 255, 0.75); }
                /* The switcher is dev-only chrome, but it is pinned over every
                   page in testing mode, so in light mode it was the one black
                   pill on 17 otherwise-light screenshots. */
                html[data-color-mode="light"] #vd-testmode .vd-tm-chip { background: #ffffff; border-color: rgba(24, 43, 48, 0.24); color: #182b30; box-shadow: 0 6px 18px rgba(24, 43, 48, 0.14); }
                html[data-color-mode="light"] #vd-testmode .vd-tm-chip:hover { border-color: #164346; }
                #vd-testmode .vd-tm-dot { width: 7px; height: 7px; border-radius: var(--ds-radius-sm, 3px); background: #5a8cff; box-shadow: 0 0 8px rgba(90, 140, 255, 0.9); }
                #vd-testmode .vd-tm-panel { position: absolute; left: 0; bottom: calc(100% + 10px); width: 290px; padding: 14px; border-radius: 12px; border: 1px solid rgba(255, 255, 255, 0.12); background: rgba(14, 17, 23, 0.97); box-shadow: 0 16px 44px rgba(0, 0, 0, 0.55); }
                #vd-testmode .vd-tm-title { margin: 0 0 10px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; opacity: 0.6; }
                #vd-testmode label { display: flex; align-items: flex-start; gap: 8px; padding: 6px 8px; border-radius: 8px; cursor: pointer; }
                #vd-testmode label:hover { background: rgba(255, 255, 255, 0.05); }
                #vd-testmode label small { display: block; opacity: 0.55; font-size: 11px; }
                #vd-testmode input { accent-color: #5a8cff; margin-top: 2px; }
                #vd-testmode .vd-tm-staff { display: none; margin: 8px 0 0; padding: 10px; border-radius: 10px; background: rgba(90, 140, 255, 0.08); border: 1px solid rgba(90, 140, 255, 0.2); }
                #vd-testmode .vd-tm-staff.vd-tm-open { display: block; }
                #vd-testmode .vd-tm-staff label { padding: 3px 4px; }
                #vd-testmode select { width: 100%; margin-top: 8px; padding: 6px 8px; border-radius: 8px; border: 1px solid rgba(255, 255, 255, 0.15); background: #10131a; color: inherit; font: inherit; }
                #vd-testmode .vd-tm-apply { width: 100%; margin-top: 12px; padding: 8px 10px; border-radius: 10px; border: 0; background: #5a8cff; color: #0a0d13; font-weight: 700; font-size: 12px; cursor: pointer; }
                #vd-testmode .vd-tm-apply:hover { background: #78a5ff; }
            </style>
            <div class="vd-tm-panel" data-vd-tm-panel hidden>
                <p class="vd-tm-title">Testing profile</p>
                <div data-vd-tm-profiles></div>
                <div class="vd-tm-staff" data-vd-tm-staff>
                    <div data-vd-tm-departments></div>
                    <select data-vd-tm-rank></select>
                </div>
                <button type="button" class="vd-tm-apply" data-vd-tm-apply>Apply &amp; reload</button>
            </div>
            <button type="button" class="vd-tm-chip" data-vd-tm-chip>
                <span class="vd-tm-dot"></span>
                <span data-vd-tm-label>Testing mode</span>
            </button>
        </div>
        <script>
        (() => {
            const root = document.getElementById("vd-testmode");
            if (!root) return;
            fetch("/__local-test/state", { credentials: "same-origin" })
                .then((res) => (res.ok ? res.json() : null))
                .then((state) => {
                    if (!state || !state.enabled) return;
                    root.hidden = false;
                    const panel = root.querySelector("[data-vd-tm-panel]");
                    const chip = root.querySelector("[data-vd-tm-chip]");
                    const label = root.querySelector("[data-vd-tm-label]");
                    const profilesBox = root.querySelector("[data-vd-tm-profiles]");
                    const staffBox = root.querySelector("[data-vd-tm-staff]");
                    const departmentsBox = root.querySelector("[data-vd-tm-departments]");
                    const rankSelect = root.querySelector("[data-vd-tm-rank]");

                    const active = state.profile;
                    const activeEntry = state.catalog.profiles.find((entry) => entry.key === active.key);
                    label.textContent = "Testing: " + (activeEntry ? activeEntry.label : active.key);

                    for (const entry of state.catalog.profiles) {
                        const row = document.createElement("label");
                        const input = document.createElement("input");
                        input.type = "radio";
                        input.name = "vd-tm-profile";
                        input.value = entry.key;
                        input.checked = entry.key === active.key;
                        const text = document.createElement("span");
                        const name = document.createElement("strong");
                        name.textContent = entry.label;
                        const hint = document.createElement("small");
                        hint.textContent = entry.description;
                        text.append(name, hint);
                        row.append(input, text);
                        profilesBox.append(row);
                    }

                    for (const dept of state.catalog.departments) {
                        const row = document.createElement("label");
                        const input = document.createElement("input");
                        input.type = "checkbox";
                        input.value = dept.key;
                        input.checked = active.departments.includes(dept.key);
                        const text = document.createElement("span");
                        text.textContent = dept.label;
                        row.append(input, text);
                        departmentsBox.append(row);
                    }

                    for (const rank of state.catalog.ranks) {
                        const option = document.createElement("option");
                        option.value = rank.key;
                        option.textContent = rank.label;
                        option.selected = rank.key === active.rank;
                        rankSelect.append(option);
                    }

                    const syncStaffBox = () => {
                        const picked = profilesBox.querySelector("input:checked");
                        staffBox.classList.toggle("vd-tm-open", picked && picked.value === "staff");
                    };
                    profilesBox.addEventListener("change", syncStaffBox);
                    syncStaffBox();

                    chip.addEventListener("click", () => {
                        panel.hidden = !panel.hidden;
                    });

                    root.querySelector("[data-vd-tm-apply]").addEventListener("click", () => {
                        const picked = profilesBox.querySelector("input:checked");
                        if (!picked) return;
                        const params = new URLSearchParams();
                        params.set("profile", picked.value);
                        if (picked.value === "staff") {
                            const departments = Array.from(
                                departmentsBox.querySelectorAll("input:checked"),
                            ).map((input) => input.value);
                            params.set("departments", departments.join(","));
                            params.set("rank", rankSelect.value);
                        }
                        params.set("next", location.pathname + location.search);
                        location.href = "/__local-test/switch?" + params.toString();
                    });
                })
                .catch(() => {});
        })();
        </script>
    `;
};
