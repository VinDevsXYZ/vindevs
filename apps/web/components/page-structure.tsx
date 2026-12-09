import { AnimatedNav } from "./animated-nav";
import type { ReactNode } from "react";
import { AppLink } from "./app-link";

export function SearchField({
    label,
    placeholder,
    value,
    showLabel = false,
}: {
    label: string;
    placeholder: string;
    value: string;
    showLabel?: boolean;
}) {
    return (
        <label className="grid min-w-0 gap-2 text-sm font-medium">
            <span className={showLabel ? undefined : "sr-only"}>{label}</span>
            <span className="vd-search-field">
                <span className="vd-search-field__icon" aria-hidden="true" />
                <input
                    type="search"
                    name="search"
                    defaultValue={value}
                    maxLength={120}
                    placeholder={placeholder}
                />
            </span>
        </label>
    );
}

export function PageHeading({
    title,
    description,
    actions,
    illustration,
}: {
    title: string;
    description?: string;
    actions?: ReactNode;
    illustration?: "assets" | "portfolios";
}) {
    return (
        <header
            className={`vd-page-heading${illustration ? " vd-page-heading--illustrated" : ""}`}
        >
            <div className="vd-page-heading__copy">
                <h1>{title}</h1>
                {description && <p>{description}</p>}
            </div>
            {actions && (
                <div className="vd-page-heading__actions">{actions}</div>
            )}
            {illustration && (
                <div
                    className={`vd-stage vd-stage--baseplate vd-heading-art vd-heading-art--${illustration}`}
                    aria-hidden="true"
                >
                    <div className="vd-heading-art__tiles">
                        <i />
                        <i />
                        <i />
                    </div>
                </div>
            )}
        </header>
    );
}

export function SectionTabs({
    label,
    links,
    current,
}: {
    label: string;
    links: readonly { label: string; href: string; value?: string }[];
    current: string;
}) {
    return (
        <AnimatedNav className="vd-section-tabs" aria-label={label}>
            {links.map(({ label: text, href, value }) => (
                <AppLink
                    key={href}
                    href={href}
                    aria-current={
                        (value ?? href) === current ? "page" : undefined
                    }
                >
                    {text}
                </AppLink>
            ))}
        </AnimatedNav>
    );
}

export function EmptyState({
    title,
    children,
    action,
}: {
    title: string;
    children: ReactNode;
    action?: ReactNode;
}) {
    return (
        <div className="vd-empty-state">
            <span className="vd-empty-state__mark" aria-hidden="true">
                <span className="vd-stud-mark" />
            </span>
            <h3>{title}</h3>
            <p>{children}</p>
            {action && (
                <div className="flex flex-wrap justify-center gap-2">
                    {action}
                </div>
            )}
        </div>
    );
}
