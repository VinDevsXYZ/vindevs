import type { VdIconName } from "../components/icons";

export type ModularAppId =
    | "workspace"
    | "marketplace"
    | "portfolios"
    | "network"
    | "skills";

export type ModularApp = {
    id: ModularAppId;
    label: string;
    href: string;
    icon: VdIconName;
    summary: string;
    tone: "blue" | "jade" | "amber" | "gold";
};

export const MODULAR_APPS: readonly ModularApp[] = [
    {
        id: "workspace",
        label: "Workspace",
        href: "/workspaces",
        icon: "workspace",
        summary: "Studio Hub, Game Ops, tasks, docs, and project chat",
        tone: "blue",
    },
    {
        id: "marketplace",
        label: "Marketplace",
        href: "/marketplace",
        icon: "marketplace",
        summary: "Hire builders, browse jobs, and license assets",
        tone: "amber",
    },
    {
        id: "portfolios",
        label: "Portfolios",
        href: "/portfolios",
        icon: "portfolios",
        summary: "Showcase shipped games, builds, and scripts",
        tone: "blue",
    },
    {
        id: "network",
        label: "Network",
        href: "/network",
        icon: "network",
        summary: "Connected Discord developer communities",
        tone: "jade",
    },
    {
        id: "skills",
        label: "Skills",
        href: "/skills",
        icon: "skills",
        summary: "Skill tracks and verified developer roles",
        tone: "gold",
    },
];

export type RolePreset = {
    id: string;
    label: string;
    description: string;
    icon: VdIconName;
    apps: ModularAppId[];
};

export const ROLE_PRESETS: readonly RolePreset[] = [
    {
        id: "founder",
        label: "Game Founder / PM",
        description: "Run your team, game analytics, plans, and MCP context.",
        icon: "gameOps",
        apps: ["workspace", "portfolios"],
    },
    {
        id: "developer",
        label: "Developer / Builder",
        description: "Show your portfolio, prove skills, and manage project tasks.",
        icon: "code",
        apps: ["portfolios", "workspace", "skills"],
    },
    {
        id: "client",
        label: "Client / Studio Buyer",
        description: "Browse portfolios, post listings, and hire builders.",
        icon: "marketplace",
        apps: ["marketplace", "portfolios"],
    },
    {
        id: "community",
        label: "Community Owner",
        description: "Connect your Discord server and run community programs.",
        icon: "network",
        apps: ["network", "marketplace", "workspace"],
    },
];

export const DEFAULT_INSTALLED_APPS: ModularAppId[] = [
    "workspace",
    "portfolios",
];

export const APPS_STORAGE_KEY = "vindevs.installedApps.v1";
export const APPS_EVENT = "vindevs:apps-changed";
