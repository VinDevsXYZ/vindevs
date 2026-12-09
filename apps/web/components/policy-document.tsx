import { SiteHeader } from "./site-header";
import type { ReactNode } from "react";
import type { LegalPath } from "../lib/legal-view";

const policyLinks = [
    { href: "/legal/terms", label: "Terms of Service" },
    { href: "/legal/privacy", label: "Privacy Policy" },
    { href: "/legal/imprint", label: "Company details" },
] as const;

type Section = { id: string; title: string; content: ReactNode };

export const section = (
    title: string,
    content: ReactNode,
    id?: string,
): Section => ({
    id:
        id ??
        title
            .replace(/^\d+\.\s*/, "")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/-+$/, ""),
    title,
    content,
});

export function PolicyList({ items }: { items: ReactNode[] }) {
    return (
        <ul>
            {items.map((item, index) => (
                <li key={index}>{item}</li>
            ))}
        </ul>
    );
}

function Contents({ sections }: { sections: Section[] }) {
    return (
        <nav aria-label="On this page">
            <ol className="flex flex-col gap-1">
                {sections.map(({ id, title }) => (
                    <li key={id}>
                        <a
                            className="legal-link flex min-h-(--vd-target) items-center px-2 py-2 text-sm lg:min-h-0"
                            href={`#${id}`}
                        >
                            {title}
                        </a>
                    </li>
                ))}
            </ol>
        </nav>
    );
}

export function PolicyDocument({
    path,
    title,
    intro,
    sections,
    signedIn,
}: {
    path: LegalPath;
    title: string;
    intro: string;
    sections: Section[];
    signedIn: boolean;
}) {
    return (
        <div className="min-h-dvh">
            <a
                href="#main-content"
                className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:m-4 focus:bg-surface focus:px-3 focus:py-2"
            >
                Skip to content
            </a>
            <SiteHeader signedIn={signedIn} returnTo={path} />
            <div className="legal-layout mx-auto max-w-[78rem] px-4 py-8 sm:px-8 sm:py-12">
                <aside className="legal-contents hidden lg:block">
                    <p className="px-2 pb-2 text-sm font-semibold">
                        On this page
                    </p>
                    <Contents sections={sections} />
                </aside>
                <main id="main-content" className="legal-article" tabIndex={-1}>
                    <header className="mb-8 flex flex-col gap-3">
                        <h1>{title}</h1>
                        <p>{intro}</p>
                    </header>
                    <nav
                        aria-label="Legal documents"
                        className="mb-8 flex flex-wrap gap-1 border-b border-line pb-3"
                    >
                        {policyLinks.map(({ href, label }) => (
                            <a
                                key={href}
                                href={href}
                                aria-current={
                                    href === path ? "page" : undefined
                                }
                                className="legal-link inline-flex min-h-(--vd-target) items-center px-3 text-sm font-medium"
                            >
                                {label}
                            </a>
                        ))}
                    </nav>
                    <details className="mb-8 rounded-lg border border-line bg-surface px-3 lg:hidden">
                        <summary className="legal-contents-summary flex min-h-(--vd-target) cursor-pointer items-center justify-between gap-4 text-sm font-semibold">
                            On this page
                        </summary>
                        <div className="border-t border-line py-2">
                            <Contents sections={sections} />
                        </div>
                    </details>
                    <div className="flex flex-col gap-8">
                        {sections.map(({ id, title, content }) => (
                            <section
                                className="border-b border-line-subtle pb-8"
                                key={id}
                                id={id}
                                tabIndex={-1}
                            >
                                <h2>{title}</h2>
                                <div className="legal-prose mt-3">
                                    {content}
                                </div>
                            </section>
                        ))}
                    </div>
                    <footer className="pt-4">
                        <a
                            className="legal-link inline-flex min-h-(--vd-target) items-center px-2 text-sm"
                            href="#main-content"
                        >
                            Back to top
                        </a>
                    </footer>
                </main>
            </div>
        </div>
    );
}
