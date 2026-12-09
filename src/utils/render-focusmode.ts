import { STREAMLINE_ICONS } from "@/utils/streamlineIcons";

type FocusModePremiumState = "active" | "inactive" | "unknown";

export type FocusModeApp = {
    id: string;
    name: string;
    path: string;
    iconMarkup: string;
    isActive?: boolean;
    group?: "primary" | "secondary" | "staff";
    section?: "explore" | "account" | "workspace" | "staff";
};

type FocusModeLink = {
    label: string;
    href: string;
    iconMarkup: string;
};

type FocusModeGroup = {
    id: string;
    label: string;
    description: string;
    links: FocusModeLink[];
};

type RenderFocusModeChromeOptions = {
    currentTitle: string;
    apps: FocusModeApp[];
    premiumState: FocusModePremiumState;
    sessionUsername?: string;
    /**
     * Whether to inline the bootstrap payload. It is ~180KB per page, 161KB
     * of which is the same SVG icon markup repeated across 91 launcher, files
     * and dock entries. Focus mode can only activate for premium sessions, so
     * for everyone else that payload described a UI they could never open.
     * runtime.js already falls back to its default payload when the node is
     * absent.
     */
    includeBootstrap?: boolean;
};

type FocusModeLaunchItem = {
    id: string;
    name: string;
    path: string;
    iconMarkup: string;
    kind: "action" | "route";
    isActive?: boolean;
    section: "system" | "explore" | "workspace" | "account" | "staff";
    dockGroup: "system" | "core" | "account" | "staff" | "running";
    meta?: string;
};

type FocusModeLauncherSection = {
    id: string;
    label: string;
    description: string;
    apps: FocusModeLaunchItem[];
};

const escapeHtml = (value: string) =>
    String(value ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const serializeJsonForScript = (value: unknown) =>
    JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");

const buildFilesGroups = (
    apps: FocusModeApp[],
    sessionUsername?: string
): FocusModeGroup[] => {
    const coreApps = apps.filter(
        (app) =>
            app.section === "explore" ||
            (!app.section && app.group !== "staff")
    );
    const workspaceApps = apps.filter((app) => app.section === "workspace");
    const accountApps = apps.filter((app) => app.section === "account");
    const staffApps = apps.filter(
        (app) => app.group === "staff" || app.section === "staff"
    );
    const groups: FocusModeGroup[] = [];

    if (coreApps.length) {
        groups.push({
            id: "core-apps",
            label: "Core Apps",
            description:
                "Browse the main VinDevs surface as launchable utilities.",
            links: coreApps.map((app) => ({
                label: app.name,
                href: app.path,
                iconMarkup: app.iconMarkup,
            })),
        });
    }

    groups.push({
        id: "publishing",
        label: "Publishing",
        description: "Quick actions for marketplace work and saved listings.",
        links: [
            {
                label: "Create New Post",
                href: "/marketplace/create",
                iconMarkup: STREAMLINE_ICONS.marketplace,
            },
            ...workspaceApps.map((app) => ({
                label: app.name,
                href: app.path,
                iconMarkup: app.iconMarkup,
            })),
        ],
    });

    groups.push(
        accountApps.length || sessionUsername
            ? {
                  id: "account",
                  label: sessionUsername
                      ? `${sessionUsername}'s Tools`
                      : "Account",
                  description:
                      "Personal controls, settings, and premium utilities.",
                  links:
                      accountApps.length > 0
                          ? accountApps.map((app) => ({
                                label: app.name,
                                href: app.path,
                                iconMarkup: app.iconMarkup,
                            }))
                          : [
                                {
                                    label: "Sign In",
                                    href: "/login/start",
                                    iconMarkup: STREAMLINE_ICONS.home,
                                },
                            ],
              }
            : {
                  id: "account",
                  label: "Account",
                  description:
                      "Personal controls, settings, and premium utilities.",
                  links: [
                      {
                          label: "Sign In",
                          href: "/login/start",
                          iconMarkup: STREAMLINE_ICONS.home,
                      },
                  ],
              }
    );

    if (staffApps.length) {
        groups.push({
            id: "staff",
            label: "Staff Utilities",
            description:
                "Staff-visible tools grouped as operational app folders.",
            links: staffApps.map((app) => ({
                label: app.name,
                href: app.path,
                iconMarkup: app.iconMarkup,
            })),
        });
    }

    return groups;
};

const buildLauncherSections = (
    apps: FocusModeLaunchItem[],
    sessionUsername?: string
): FocusModeLauncherSection[] => {
    const sections: FocusModeLauncherSection[] = [];
    const systemApps = apps.filter((app) => app.section === "system");
    const exploreApps = apps.filter((app) => app.section === "explore");
    const workspaceApps = apps.filter((app) => app.section === "workspace");
    const accountApps = apps.filter((app) => app.section === "account");
    const staffApps = apps.filter((app) => app.section === "staff");

    if (systemApps.length) {
        sections.push({
            id: "system",
            label: "System",
            description: "Desktop surfaces and launch controls.",
            apps: systemApps,
        });
    }

    if (exploreApps.length) {
        sections.push({
            id: "explore",
            label: "Core Applications",
            description: "The main public VinDevs surfaces.",
            apps: exploreApps,
        });
    }

    if (workspaceApps.length) {
        sections.push({
            id: "workspace",
            label: "Workspace",
            description: "Creation flows, saved work, and collaboration tools.",
            apps: workspaceApps,
        });
    }

    if (accountApps.length) {
        sections.push({
            id: "account",
            label: sessionUsername ? `${sessionUsername}'s Desk` : "Account",
            description: "Personal controls, settings, and billing.",
            apps: accountApps,
        });
    }

    if (staffApps.length) {
        sections.push({
            id: "staff",
            label: "Staff Operations",
            description: "Restricted staff utilities and review surfaces.",
            apps: staffApps,
        });
    }

    return sections;
};

const buildActionItem = (
    id: string,
    name: string,
    path: string,
    iconMarkup: string,
    meta: string
): FocusModeLaunchItem => ({
    id,
    name,
    path,
    iconMarkup,
    kind: "action",
    section: "system",
    dockGroup: "system",
    meta,
});

const isPinnedDockRoute = (app: FocusModeLaunchItem) =>
    app.kind === "route" &&
    (app.id === "compose" ||
        app.id === "post-studio" ||
        app.path === "/marketplace" ||
        app.path === "/promoted-games" ||
        app.path === "/portfolios" ||
        app.path === "/guilds" ||
        app.path === "/skills" ||
        app.path === "/tickets" ||
        app.path === "/profile" ||
        app.path === "/staff/apps");

const resolveDockGroup = (
    app: FocusModeApp
): FocusModeLaunchItem["dockGroup"] => {
    if (app.group === "staff" || app.section === "staff") return "staff";
    if (app.section === "account") return "account";
    return "core";
};

export const renderFocusModeChrome = ({
    currentTitle,
    apps,
    premiumState,
    sessionUsername,
    includeBootstrap = true,
}: RenderFocusModeChromeOptions) => {
    const launcherActionApps: FocusModeLaunchItem[] = [
        buildActionItem(
            "applications",
            "Applications",
            "#focus-mode-applications",
            STREAMLINE_ICONS.category,
            "Open the complete app library"
        ),
        buildActionItem(
            "files",
            "Files",
            "#focus-mode-files",
            STREAMLINE_ICONS.inventory,
            "Open workspace folders and groups"
        ),
    ];

    const workspaceUtilityApps: FocusModeLaunchItem[] = [
        {
            id: "compose",
            name: "Compose",
            path: "/marketplace/create",
            iconMarkup: STREAMLINE_ICONS.start,
            kind: "route",
            section: "workspace",
            dockGroup: "system",
            meta: "Start a new marketplace post",
        },
        {
            id: "post-studio",
            name: "Post Studio",
            path: "/profile#marketplace-post-studio",
            iconMarkup: STREAMLINE_ICONS.category,
            kind: "route",
            section: "workspace",
            dockGroup: "system",
            meta: "Manage live listings and drafts",
        },
    ];

    const routeApps: FocusModeLaunchItem[] = apps.map((app) => ({
        ...app,
        kind: "route",
        section:
            app.group === "staff" || app.section === "staff"
                ? "staff"
                : app.section === "workspace"
                  ? "workspace"
                  : app.section === "account"
                    ? "account"
                    : "explore",
        dockGroup: resolveDockGroup(app),
        meta:
            app.section === "workspace"
                ? "Workspace tool"
                : app.section === "account"
                  ? "Account surface"
                  : app.group === "staff" || app.section === "staff"
                    ? "Staff utility"
                    : "Application surface",
    }));

    const launcherApps = [
        ...launcherActionApps,
        ...workspaceUtilityApps,
        ...routeApps,
    ];

    const activeRouteApp =
        routeApps.find((app) => app.isActive) ??
        workspaceUtilityApps.find((app) => app.isActive) ??
        null;

    const pinnedDockApps = [
        ...launcherActionApps,
        ...workspaceUtilityApps.filter(isPinnedDockRoute),
        ...routeApps.filter(isPinnedDockRoute),
    ];
    const dockApps = activeRouteApp && !pinnedDockApps.some((app) => app.id === activeRouteApp.id)
        ? [
              ...pinnedDockApps,
              {
                  ...activeRouteApp,
                  dockGroup: "running",
                  meta: "Currently active app",
              },
          ]
        : pinnedDockApps;

    const desktopShortcuts = [
        launcherActionApps[0],
        launcherActionApps[1],
        workspaceUtilityApps.find((app) => app.id === "post-studio"),
        activeRouteApp,
    ].filter(
        (item, index, collection): item is FocusModeLaunchItem => {
            if (!item) return false;
            return (
                collection.findIndex((candidate) => candidate?.id === item.id) ===
                index
            );
        }
    );

    const filesGroups = buildFilesGroups(apps, sessionUsername);
    const launcherSections = buildLauncherSections(launcherApps, sessionUsername);
    const bootstrapPayload = {
        currentTitle,
        premiumState,
        filesGroups,
        launcherSections,
        desktopShortcuts,
        dockAppIds: dockApps.map((app) => app.id),
        sessionUsername: sessionUsername ?? null,
    };

    const navButtonMarkup = `
        <button
            class="nav-focusmode-button"
            type="button"
            data-focus-mode-toggle
            data-focus-mode-premium-state="${escapeHtml(premiumState)}"
            aria-pressed="false"
            aria-label="Toggle Focus Mode"
        >
            <span class="nav-focusmode-button__icon" aria-hidden="true">${STREAMLINE_ICONS.inventory}</span>
            <span class="nav-focusmode-button__label">Focus Mode</span>
            ${
                premiumState === "inactive"
                    ? '<span class="nav-focusmode-button__pill">Premium</span>'
                    : ""
            }
        </button>
    `;

    const dockGroupOrder: Array<FocusModeLaunchItem["dockGroup"]> = [
        "system",
        "core",
        "account",
        "staff",
        "running",
    ];
    const dockMarkup = dockGroupOrder
        .map((dockGroup) => {
            const groupApps = dockApps.filter((app) => app.dockGroup === dockGroup);
            if (!groupApps.length) return "";
            const groupMarkup = groupApps
                .map((app) => {
                    const activeClass = app.isActive ? " is-active" : "";
                    const href =
                        app.kind === "action"
                            ? `href="${escapeHtml(app.path)}" data-focus-mode-action="${escapeHtml(
                                  app.id
                              )}"`
                            : `href="${escapeHtml(app.path)}"`;
                    return `
                        <a
                            class="focus-mode-dock-app${activeClass}"
                            ${href}
                            data-focus-mode-app="${escapeHtml(app.id)}"
                            data-focus-mode-app-group="${escapeHtml(dockGroup)}"
                            data-focus-mode-app-kind="${escapeHtml(app.kind)}"
                            data-focus-mode-app-name="${escapeHtml(app.name)}"
                            data-vd-tip="${escapeHtml(app.meta || app.name)}"
                        >
                            <span class="focus-mode-dock-app__icon" aria-hidden="true">${app.iconMarkup}</span>
                            <span class="focus-mode-dock-app__label">${escapeHtml(app.name)}</span>
                            <span class="focus-mode-dock-app__indicator" aria-hidden="true"></span>
                        </a>
                    `;
                })
                .join("");
            return `
                <div class="focus-mode-dock__section" data-focus-mode-dock-group="${escapeHtml(
                    dockGroup
                )}">
                    ${groupMarkup}
                </div>
            `;
        })
        .filter(Boolean)
        .join('<span class="focus-mode-dock__divider" aria-hidden="true"></span>');

    const chromeMarkup = `
        <div class="focus-mode-root" data-focus-mode-root aria-hidden="true">
            <div class="focus-mode-wallpaper" aria-hidden="true"></div>
            <div class="focus-mode-menubar">
                <div class="focus-mode-menubar__brand">
                    <span class="focus-mode-menubar__brand-mark" aria-hidden="true">${STREAMLINE_ICONS.inventory}</span>
                    <div>
                        <strong>VinDevs Developer OS</strong>
                        <span data-focus-mode-page-title>${escapeHtml(currentTitle)}</span>
                    </div>
                </div>
                <div class="focus-mode-menubar__meta">
                    <button
                        class="focus-mode-menubar__search"
                        type="button"
                        data-palette-open
                        aria-label="Search"
                        data-vd-tip="Search, ⌘K"
                        data-vd-tip-pos="bottom"
                    >${STREAMLINE_ICONS.search}</button>
                    <span class="focus-mode-menubar__status" data-focus-mode-status>Workspace standby</span>
                    <span class="focus-mode-menubar__clock" data-focus-mode-clock>--:--</span>
                    <button
                        class="focus-mode-menubar__toggle"
                        type="button"
                        data-focus-mode-toggle
                        data-focus-mode-premium-state="${escapeHtml(premiumState)}"
                        aria-pressed="false"
                    >
                        <span class="nav-focusmode-button__label">Focus Mode</span>
                    </button>
                </div>
            </div>

            <aside class="focus-mode-desktop" data-focus-mode-shortcuts></aside>

            <section class="focus-mode-launcher-window" data-focus-mode-launcher-window hidden>
                <div class="focus-mode-window focus-mode-window--launcher">
                    <div class="focus-mode-window__header">
                        <div class="focus-mode-window__identity">
                            <span class="focus-mode-window__traffic" aria-hidden="true">
                                <span></span><span></span><span></span>
                            </span>
                            <div>
                                <span class="focus-mode-window__eyebrow">Applications</span>
                                <h3>All Apps</h3>
                            </div>
                        </div>
                        <button class="ghost-button" type="button" data-focus-mode-launcher-close>Close</button>
                    </div>
                    <div class="focus-mode-launcher-grid" data-focus-mode-launcher-grid></div>
                </div>
            </section>

            <section class="focus-mode-files-window" data-focus-mode-files-window hidden>
                <div class="focus-mode-window">
                    <div class="focus-mode-window__header">
                        <div class="focus-mode-window__identity">
                            <span class="focus-mode-window__traffic" aria-hidden="true">
                                <span></span><span></span><span></span>
                            </span>
                            <div>
                                <span class="focus-mode-window__eyebrow">Files</span>
                                <h3>Workspace Groups</h3>
                            </div>
                        </div>
                        <button class="ghost-button" type="button" data-focus-mode-files-close>Close</button>
                    </div>
                    <div class="focus-mode-files-grid" data-focus-mode-files-grid></div>
                </div>
            </section>

            <div class="focus-mode-context-menu" data-focus-mode-context-menu hidden></div>

            <div class="focus-mode-dock-wrap">
                <nav class="focus-mode-dock" aria-label="Focus mode app dock" data-focus-mode-dock>
                    ${dockMarkup}
                </nav>
            </div>

            ${
                includeBootstrap
                    ? `<script type="application/json" id="focus-mode-bootstrap">${serializeJsonForScript(
                          bootstrapPayload
                      )}</script>`
                    : ""
            }
        </div>
    `;

    return {
        navButtonMarkup,
        chromeMarkup,
    };
};
