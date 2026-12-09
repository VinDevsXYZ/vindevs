import type { ReactNode } from "react";
import type { ModularAppId } from "../lib/apps-catalog";

export type VdIconName =
    | "home"
    | "news"
    | "apps"
    | "workspace"
    | "gameOps"
    | "studio"
    | "marketplace"
    | "portfolios"
    | "network"
    | "skills"
    | "video"
    | "image"
    | "model3d"
    | "upload"
    | "link"
    | "search"
    | "filters"
    | "check"
    | "plus"
    | "code"
    | "palette"
    | "cube"
    | "sparkles"
    | "mic"
    | "compass"
    | "share"
    | "dollar"
    | "users"
    | "clipboard"
    | "cpu"
    | "shield"
    | "budget"
    | "alert"
    | "calendar"
    | "trash"
    | "external";

const paths: Record<VdIconName, ReactNode> = {
    home: (
        <>
            <path d="M3 10.5 12 3l9 7.5" />
            <path d="M5.5 8.5V20h13V8.5" />
        </>
    ),
    news: (
        <>
            <path d="M10.5 20.5h3" />
            <path d="M18 10a6 6 0 1 0-12 0v4.5c0 .9-.7 1.8-1.5 2.2h15c-.8-.4-1.5-1.3-1.5-2.2V10Z" />
        </>
    ),
    apps: (
        <>
            <rect x="3.5" y="3.5" width="4" height="4" rx="1" />
            <rect x="10" y="3.5" width="4" height="4" rx="1" />
            <rect x="16.5" y="3.5" width="4" height="4" rx="1" />
            <rect x="3.5" y="10" width="4" height="4" rx="1" />
            <rect x="10" y="10" width="4" height="4" rx="1" />
            <rect x="16.5" y="10" width="4" height="4" rx="1" />
            <rect x="3.5" y="16.5" width="4" height="4" rx="1" />
            <rect x="10" y="16.5" width="4" height="4" rx="1" />
            <rect x="16.5" y="16.5" width="4" height="4" rx="1" />
        </>
    ),
    workspace: (
        <>
            <path d="M12 3.5 3.5 8l8.5 4.5L20.5 8 12 3.5Z" />
            <path d="M3.5 12.5 12 17l8.5-4.5" />
            <path d="M3.5 16.5 12 21l8.5-4.5" />
        </>
    ),
    gameOps: (
        <>
            <path d="m3.5 16.5 5.5-5.5 3.8 3.8 7.7-7.8" />
            <path d="M15.5 7h5v5" />
        </>
    ),
    studio: (
        <>
            <path d="M20 7.8v8.4a1.8 1.8 0 0 1-.9 1.6l-6.2 3.5a1.8 1.8 0 0 1-1.8 0l-6.2-3.5A1.8 1.8 0 0 1 4 16.2V7.8a1.8 1.8 0 0 1 .9-1.6l6.2-3.5a1.8 1.8 0 0 1 1.8 0l6.2 3.5a1.8 1.8 0 0 1 .9 1.6Z" />
            <path d="M4.5 7.2 12 11.5l7.5-4.3" />
            <path d="M12 21v-9.5" />
        </>
    ),
    marketplace: (
        <>
            <path d="M3.5 10.5h17v-3l-2-4h-13l-2 4v3Z" />
            <path d="M5 10.5V20h14v-9.5" />
            <path d="M12 10.5V20" />
        </>
    ),
    portfolios: (
        <>
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <path d="M9.5 4v16" />
            <path d="M9.5 12H21" />
        </>
    ),
    network: (
        <>
            <circle cx="9" cy="9" r="3" />
            <circle cx="16.5" cy="10" r="2.2" />
            <path d="M3.5 19.5a5.5 5.5 0 0 1 11 0" />
            <path d="M15 19.5a4 4 0 0 1 5.5-3.2" />
        </>
    ),
    skills: (
        <>
            <path d="M12 15.5V21" />
            <path d="M7 21h10" />
            <path d="M6.5 3.5h11V9a5.5 5.5 0 0 1-11 0V3.5Z" />
            <path d="M6.5 5H3.5v3a3 3 0 0 0 3 3" />
            <path d="M17.5 5h3v3a3 3 0 0 1-3 3" />
        </>
    ),
    video: (
        <>
            <rect x="2.5" y="5.5" width="13.5" height="13" rx="2" />
            <path d="m16 10 5.5-3v10L16 14" />
        </>
    ),
    image: (
        <>
            <rect x="3" y="4" width="18" height="16" rx="2" />
            <circle cx="8.5" cy="9.5" r="1.5" />
            <path d="m21 15-4.8-4.8a1.5 1.5 0 0 0-2.1 0L6 18.3" />
        </>
    ),
    model3d: (
        <>
            <path d="M12 3 4.5 7.3v9.4L12 21l7.5-4.3V7.3L12 3Z" />
            <path d="m4.5 7.3 7.5 4.3 7.5-4.3" />
            <path d="M12 11.6V21" />
            <circle cx="12" cy="11.6" r="1.4" fill="currentColor" stroke="none" />
        </>
    ),
    upload: (
        <>
            <path d="M12 15.5V4.5" />
            <path d="m7.5 9 4.5-4.5L16.5 9" />
            <path d="M4 15.5v3A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-3" />
        </>
    ),
    link: (
        <>
            <path d="M10 13.5a4.5 4.5 0 0 0 6.4 0l2.4-2.4a4.5 4.5 0 0 0-6.4-6.4L11 6" />
            <path d="M14 10.5a4.5 4.5 0 0 0-6.4 0l-2.4 2.4a4.5 4.5 0 0 0 6.4 6.4L13 18" />
        </>
    ),
    search: (
        <>
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4.5 4.5" />
        </>
    ),
    filters: (
        <>
            <path d="M4 7h16" />
            <path d="M7 12h10" />
            <path d="M10 17h4" />
        </>
    ),
    check: <path d="m5 12.5 4.5 4.5L19 7" />,
    plus: (
        <>
            <path d="M12 5v14" />
            <path d="M5 12h14" />
        </>
    ),
    code: (
        <>
            <path d="m8.5 8-4.5 4 4.5 4" />
            <path d="m15.5 8 4.5 4-4.5 4" />
            <path d="m13.5 5.5-3 13" />
        </>
    ),
    palette: (
        <>
            <path d="M12 21a9 9 0 1 1 9-9c0 1.7-1.3 2.5-2.8 2.5h-1.6a2.3 2.3 0 0 0-1.6 3.9 1.6 1.6 0 0 1-1.1 2.5 9 9 0 0 1-1.9.1Z" />
            <circle cx="7.8" cy="11.8" r="1" fill="currentColor" stroke="none" />
            <circle cx="10.2" cy="7.8" r="1" fill="currentColor" stroke="none" />
            <circle cx="14.5" cy="7.6" r="1" fill="currentColor" stroke="none" />
        </>
    ),
    cube: (
        <>
            <path d="M20 7.8v8.4a1.8 1.8 0 0 1-.9 1.6l-6.2 3.5a1.8 1.8 0 0 1-1.8 0l-6.2-3.5A1.8 1.8 0 0 1 4 16.2V7.8a1.8 1.8 0 0 1 .9-1.6l6.2-3.5a1.8 1.8 0 0 1 1.8 0l6.2 3.5a1.8 1.8 0 0 1 .9 1.6Z" />
            <path d="M4.5 7.2 12 11.5l7.5-4.3" />
            <path d="M12 21v-9.5" />
        </>
    ),
    sparkles: (
        <>
            <path d="m12 3 1.7 4.8L18.5 9.5l-4.8 1.7L12 16l-1.7-4.8L5.5 9.5l4.8-1.7L12 3Z" />
            <path d="m19 15 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" />
        </>
    ),
    mic: (
        <>
            <rect x="9" y="3" width="6" height="11" rx="3" />
            <path d="M5.5 11a6.5 6.5 0 0 0 13 0" />
            <path d="M12 17.5V21" />
            <path d="M8.5 21h7" />
        </>
    ),
    compass: (
        <>
            <circle cx="12" cy="12" r="9" />
            <path d="m15.5 8.5-2.2 4.8-4.8 2.2 2.2-4.8 4.8-2.2Z" />
        </>
    ),
    share: (
        <>
            <circle cx="17.5" cy="5.5" r="2.5" />
            <circle cx="6.5" cy="12" r="2.5" />
            <circle cx="17.5" cy="18.5" r="2.5" />
            <path d="m8.7 13.3 6.6 3.9" />
            <path d="m15.3 6.8-6.6 3.9" />
        </>
    ),
    dollar: (
        <>
            <path d="M12 3v18" />
            <path d="M16.2 6.5H10a3 3 0 0 0 0 6h4a3 3 0 0 1 0 6H7.5" />
        </>
    ),
    users: (
        <>
            <circle cx="9" cy="8.5" r="3" />
            <path d="M3.5 19.5a5.5 5.5 0 0 1 11 0" />
            <circle cx="16.5" cy="9.5" r="2.3" />
            <path d="M16 14.5a4.5 4.5 0 0 1 4.5 4.5" />
        </>
    ),
    clipboard: (
        <>
            <rect x="5" y="4.5" width="14" height="16.5" rx="2" />
            <path d="M9 4.5V3h6v1.5" />
            <path d="M8.5 10.5h7" />
            <path d="M8.5 14.5h5" />
        </>
    ),
    cpu: (
        <>
            <rect x="6" y="6" width="12" height="12" rx="2" />
            <rect x="9.5" y="9.5" width="5" height="5" rx="0.8" />
            <path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" />
        </>
    ),
    shield: (
        <>
            <path d="M12 3 4.5 6v5.5c0 4.8 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.7 7.5-9.5V6L12 3Z" />
            <path d="m9 12 2 2 4-4" />
        </>
    ),
    budget: (
        <>
            <rect x="3" y="5" width="18" height="14" rx="2" />
            <path d="M3 10h18" />
            <path d="M7.5 15h3" />
        </>
    ),
    alert: (
        <>
            <path d="M12 3.5 2.8 19.5h18.4L12 3.5Z" />
            <path d="M12 10v4" />
            <circle cx="12" cy="17" r="0.8" fill="currentColor" stroke="none" />
        </>
    ),
    calendar: (
        <>
            <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
            <path d="M8 3v4M16 3v4M3.5 9.5h17" />
        </>
    ),
    trash: (
        <>
            <path d="M4 7h16" />
            <path d="M10 11v6M14 11v6" />
            <path d="M5 7l1 13a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1l1-13" />
            <path d="M9 7V4h6v3" />
        </>
    ),
    external: (
        <>
            <path d="M14 4h6v6" />
            <path d="M10 14 20 4" />
            <path d="M19 14v5a1.5 1.5 0 0 1-1.5 1.5H5.5A1.5 1.5 0 0 1 4 19V7.5A1.5 1.5 0 0 1 5.5 6H10" />
        </>
    ),
};

export function VdIcon({
    name,
    size = 18,
    className = "",
}: {
    name: VdIconName;
    size?: number;
    className?: string;
}) {
    return (
        <svg
            viewBox="0 0 24 24"
            width={size}
            height={size}
            aria-hidden="true"
            className={`shrink-0 ${className}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            strokeLinecap="round"
            strokeLinejoin="round"
        >
            {paths[name]}
        </svg>
    );
}

const APP_BADGES: Record<
    ModularAppId,
    { icon: VdIconName; bg: string; fg: string; border: string }
> = {
    workspace: {
        icon: "workspace",
        bg: "bg-accent-surface",
        fg: "text-accent-text",
        border: "border-accent-line",
    },
    marketplace: {
        icon: "marketplace",
        bg: "bg-(--vd-warning-surface)",
        fg: "text-(--vd-warning-text)",
        border: "border-(--vd-warning-border)",
    },
    portfolios: {
        icon: "portfolios",
        bg: "bg-(--vd-success-surface)",
        fg: "text-(--vd-success-text)",
        border: "border-(--vd-success-border)",
    },
    network: {
        icon: "network",
        bg: "bg-accent-surface",
        fg: "text-accent-text",
        border: "border-accent-line",
    },
    skills: {
        icon: "skills",
        bg: "bg-(--vd-premium-surface)",
        fg: "text-(--vd-premium-text)",
        border: "border-(--vd-premium-border)",
    },
};

export function AppBadgeIcon({ id }: { id: ModularAppId }) {
    const style = APP_BADGES[id];
    return (
        <span
            className={`grid size-11 shrink-0 place-items-center rounded-md border ${style.bg} ${style.fg} ${style.border}`}
            aria-hidden="true"
        >
            <VdIcon name={style.icon} size={20} />
        </span>
    );
}
