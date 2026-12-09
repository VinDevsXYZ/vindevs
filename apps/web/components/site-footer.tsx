import { AppLink } from "./app-link";

const directoryLinks = [
    { href: "/network", label: "Network" },
    { href: "/skills", label: "Skills" },
];

const legalLinks = [
    { href: "/legal/terms", label: "Terms" },
    { href: "/legal/privacy", label: "Privacy" },
    { href: "/legal/imprint", label: "Company details" },
];

export function SiteFooter() {
    return (
        <footer className="mt-auto border-t border-line bg-canvas-subtle">
            <div className="vd-shell-width flex flex-wrap items-center justify-between gap-4 py-6 text-sm text-ink-muted">
                <div className="flex flex-wrap items-center gap-3">
                    <span className="font-semibold text-ink">VinDevs</span>
                    <span aria-hidden="true">·</span>
                    <span>VinDevs XYZ LLC, Delaware, USA</span>
                </div>
                <nav
                    aria-label="Footer links"
                    className="flex flex-wrap items-center gap-1"
                >
                    {[...directoryLinks, ...legalLinks].map(({ href, label }) => (
                        <AppLink
                            key={href}
                            href={href}
                            className="legal-link inline-flex min-h-(--vd-target) items-center rounded-sm px-3 text-sm"
                        >
                            {label}
                        </AppLink>
                    ))}
                </nav>
            </div>
        </footer>
    );
}
