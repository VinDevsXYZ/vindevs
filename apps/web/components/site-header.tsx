import { AnimatedNav } from "./animated-nav";
import { AppLauncher } from "./app-launcher";
import { AppLink } from "./app-link";
import { HeaderAvatar } from "./header-avatar";
import { VdIcon, type VdIconName } from "./icons";
import { NotificationBell } from "./notification-bell";

// Universal tabs stay pinned for every user regardless of role (like Odoo's core bar).
// Role-specific apps are added/removed via AppLauncher.
const universalNavigation: { href: string; label: string; icon: VdIconName }[] =
    [
        { href: "/", label: "Feed", icon: "home" },
        { href: "/news", label: "News", icon: "news" },
    ];

export function SiteHeader({
    signedIn,
    returnTo,
    unreadNotifications,
    userName,
    avatarUrl,
}: {
    signedIn: boolean;
    returnTo: string;
    /** Server-rendered so the badge is right on first paint. */
    unreadNotifications?: number;
    userName?: string | null;
    avatarUrl?: string | null;
}) {
    const pathname = returnTo.split(/[?#]/, 1)[0];
    return (
        <header className="vd-site-header border-b border-line-subtle">
            <div className="vd-shell-width grid grid-cols-[1fr_auto] items-center gap-x-2 py-2 sm:grid-cols-[auto_1fr_auto] sm:gap-x-6">
                <AppLink
                    href="/"
                    className="col-start-1 row-start-1 flex min-h-(--vd-target) w-fit items-center gap-2 font-bold !text-ink"
                >
                    <img
                        src="/vindevs-mark.svg"
                        alt=""
                        width={20}
                        height={20}
                    />
                    VinDevs
                </AppLink>
                <AnimatedNav
                    aria-label="Site navigation"
                    className="vd-global-nav col-span-2 col-start-1 row-start-2 flex flex-wrap items-center gap-1 sm:col-span-1 sm:col-start-2 sm:row-start-1"
                >
                    {universalNavigation.map(({ href, label, icon }) => (
                        <AppLink
                            key={href}
                            className="inline-flex min-h-(--vd-target) items-center gap-2 whitespace-nowrap px-2.5 text-sm font-medium sm:px-3"
                            href={href}
                            aria-current={
                                pathname === href ||
                                (href !== "/" &&
                                    pathname.startsWith(`${href}/`))
                                    ? "page"
                                    : undefined
                            }
                        >
                            <VdIcon name={icon} size={16} />
                            <span>{label}</span>
                        </AppLink>
                    ))}
                    <AppLauncher pathname={pathname} />
                </AnimatedNav>
                <div className="col-start-2 row-start-1 flex items-center gap-1 sm:col-start-3">
                    {signedIn && (
                        <NotificationBell unread={unreadNotifications ?? 0} />
                    )}
                    {signedIn ? (
                        <HeaderAvatar
                            userName={userName}
                            avatarUrl={avatarUrl}
                        />
                    ) : (
                        <a
                            className="vd-quiet-button"
                            href={`/login?redirect=${encodeURIComponent(returnTo)}`}
                        >
                            Sign in
                        </a>
                    )}
                </div>
            </div>
        </header>
    );
}
