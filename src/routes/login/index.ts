import type { Request, Response } from "express";
import { buildViewContext } from "@/views/_context";
import { load as loadLoginView } from "@/views/login/index";
import { renderPage } from "@utils/render";
import { STREAMLINE_ICONS, UI_ICONS } from "@/utils/streamlineIcons";
import {
    getMarketplaceDiscordLoginUrl,
} from "@/services/AuthService/marketplaceAccess";

const escapeHtml = (value: string) =>
    value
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

type ProviderKey = "discord" | "google" | "github" | "steam";

const PROVIDERS: Array<{
    key: ProviderKey;
    label: string;
    description: string;
    href: string;
    logo: string;
    primary?: boolean;
    comingSoon?: boolean;
}> = [
    {
        key: "discord",
        label: "Continue with Discord",
        description: "Recommended for marketplace identity, reviews, delivery, and account recovery.",
        href: "/login/start?redirect=/verify",
        logo: "/assets/auth/discord.svg",
        primary: true,
    },
    {
        key: "google",
        label: "Continue with Google",
        description: "Use as a recovery sign-in method after your VinDevs identity exists.",
        href: "/profile/google/start?redirect=/verify",
        logo: "/assets/auth/google.svg",
    },
    {
        key: "github",
        label: "Continue with GitHub",
        description: "Useful for creator profiles and development-linked accounts.",
        href: "/profile/github/start?redirect=/verify",
        logo: "/assets/auth/github.svg",
    },
    {
        key: "steam",
        label: "Continue with Steam",
        description: "Sign in with Steam for PC, Steamworks, and indie studio profiles.",
        href: "",
        logo: "/assets/auth/steam.svg",
        comingSoon: true,
    },
];

const ONBOARDING_OPTIONS = [
    {
        key: "creator",
        label: "Creator",
        description: "Build a portfolio, publish assets, and receive protected work.",
        nextHref: "/portfolios/create",
    },
    {
        key: "buyer",
        label: "Buyer",
        description: "Find sellers, compare proof, and keep purchases traceable.",
        nextHref: "/marketplace",
    },
    {
        key: "both",
        label: "Both",
        description: "Switch between buying, selling, and marketplace history.",
        nextHref: "/",
    },
] as const;

const renderProviderButton = (provider: (typeof PROVIDERS)[number]) =>
    provider.comingSoon
        ? `
    <div class="login-provider login-provider--soon" aria-disabled="true">
        <span class="login-provider__icon login-provider__icon--dark">
            <img src="${escapeHtml(provider.logo)}" alt="" aria-hidden="true" />
        </span>
        <span class="login-provider__copy">
            <strong>${escapeHtml(provider.label)} <span class="login-provider__badge">Soon</span></strong>
            <small>${escapeHtml(provider.description)}</small>
        </span>
    </div>
`
        : `
    <a class="login-provider${
        provider.primary ? " login-provider--primary" : ""
    }" href="${escapeHtml(provider.href)}" data-route-loading="oauth">
        <span class="login-provider__icon">
            <img src="${escapeHtml(provider.logo)}" alt="" aria-hidden="true" />
        </span>
        <span class="login-provider__copy">
            <strong>${escapeHtml(provider.label)}</strong>
            <small>${escapeHtml(provider.description)}</small>
        </span>
    </a>
`;

const renderOnboardingOptions = (locked: boolean) => `
    <div class="login-next-options" ${locked ? 'aria-disabled="true"' : ""}>
        ${ONBOARDING_OPTIONS.map(
            (option) => `
                <button
                    class="login-next-option"
                    type="button"
                    data-onboarding-intent="${escapeHtml(option.key)}"
                    data-next-href="${escapeHtml(option.nextHref)}"
                    ${locked ? "disabled" : ""}
                >
                    <strong>${escapeHtml(option.label)}</strong>
                    <small>${escapeHtml(option.description)}</small>
                </button>
            `
        ).join("")}
    </div>
`;

export async function GET(req: Request, res: Response) {
    res.setHeader("Cache-Control", "no-store, private");

    // Reads live in src/views/login/index.ts.
    const result = await loadLoginView(buildViewContext(req));
    if (result.kind !== "view") {
        return res.status(500).send("Sign-in unavailable.");
    }
    const { isAuthenticated, marketplaceReady, providerNotice } =
        result.envelope.data;
    const { shell } = result.envelope;
    const sessionUser = shell.sessionUser;

    const providerRecovery =
        providerNotice === "link-discord-first"
            ? `<div class="login-inline-alert"><strong>Use Discord first</strong><span>Sign in with Discord to establish your VinDevs identity, then connect Google or GitHub from your profile.</span></div>`
            : providerNotice === "provider-failed"
              ? `<div class="login-inline-alert"><strong>Provider sign-in unavailable</strong><span>That sign-in method could not be completed. Try Discord or another connected provider.</span></div>`
              : "";

    const loginStyles = `
        <style>
            .login-dialog-page main {
                min-height: calc(100dvh - var(--vd-top-h, 60px));
                display: grid;
                place-items: center;
                padding: clamp(18px, 4vw, 52px);
            }
            .login-dialog-page main > .container {
                width: min(100%, 920px);
                max-width: 920px;
                padding: 0;
            }
            .login-shell {
                overflow: hidden;
                border: 1px solid oklch(42% 0.018 205 / 0.58);
                border-radius: 16px;
                background: oklch(17% 0.012 205 / 0.98);
                box-shadow: 0 1px 2px oklch(6% 0.02 252 / 0.5);
                display: grid;
                grid-template-columns: minmax(280px, 0.78fr) minmax(0, 1.22fr);
            }
            .login-brand-panel {
                display: grid;
                align-content: space-between;
                gap: 34px;
                min-height: 560px;
                padding: clamp(26px, 4vw, 42px);
                border-right: 1px solid oklch(42% 0.018 205 / 0.46);
                background: linear-gradient(165deg, oklch(22% 0.03 190), oklch(12% 0.014 205));
            }
            .login-brand-lockup {
                display: grid;
                gap: 16px;
                justify-items: center;
                text-align: center;
            }
            .login-brand-mark {
                display: grid;
                place-items: center;
            }
            .login-brand-mark img {
                width: auto;
                height: clamp(88px, 12vw, 116px);
                object-fit: contain;
            }
            .login-brand-lockup h1 {
                margin: 0;
                font-size: clamp(2rem, 4vw, 3rem);
                line-height: 1;
                letter-spacing: 0;
            }
            .login-brand-lockup p {
                margin: 0 auto;
                max-width: 36ch;
                color: oklch(80% 0.012 205);
                line-height: 1.55;
            }
            .login-stage-list {
                display: grid;
                gap: 12px;
                margin: 0;
                padding: 0;
                list-style: none;
            }
            .login-stage-list li {
                display: grid;
                grid-template-columns: 34px minmax(0, 1fr);
                gap: 12px;
                align-items: start;
                color: oklch(76% 0.012 205);
                font-size: 0.9rem;
                line-height: 1.45;
            }
            .login-stage-list b {
                width: 34px;
                height: 34px;
                display: grid;
                place-items: center;
                border-radius: var(--ds-radius-md);
                border: 1px solid var(--ds-border);
                background: oklch(78% 0.12 174 / 0.12);
                color: oklch(88% 0.09 174);
                font: 600 0.84rem/1 ui-monospace, SFMono-Regular, Menlo, monospace;
            }
            .login-stage-list strong {
                display: block;
                margin-bottom: 2px;
                color: oklch(96% 0.006 205);
                font-size: 0.94rem;
            }
            .login-panel {
                display: grid;
                gap: 20px;
                align-content: center;
                padding: clamp(24px, 4vw, 42px);
            }
            .login-section {
                display: grid;
                gap: 14px;
            }
            .login-section__header {
                display: flex;
                align-items: flex-start;
                justify-content: space-between;
                gap: 14px;
            }
            .login-eyebrow {
                margin: 0;
                color: oklch(72% 0.012 205);
                font-size: 0.76rem;
                font-weight: 600;
                letter-spacing: 0;
            }
            .login-section h2 {
                margin: 4px 0 0;
                font-size: clamp(1.6rem, 3vw, 2.25rem);
                line-height: 1.08;
                letter-spacing: 0;
            }
            .login-section p {
                margin: 0;
                color: oklch(78% 0.012 205);
                line-height: 1.56;
            }
            .login-step-pill {
                flex: 0 0 auto;
                display: inline-flex;
                align-items: center;
                min-height: 30px;
                padding: 0 10px;
                border-radius: var(--ds-radius-md);
                border: 1px solid var(--ds-border);
                background: oklch(78% 0.12 174 / 0.1);
                color: oklch(88% 0.09 174);
                font-size: 0.76rem;
                font-weight: 600;
            }
            .login-provider-list {
                display: grid;
                gap: 10px;
            }
            .login-provider {
                min-height: 66px;
                display: grid;
                grid-template-columns: 42px minmax(0, 1fr);
                gap: 12px;
                align-items: center;
                padding: 11px 13px;
                border-radius: 12px;
                border: 1px solid oklch(42% 0.018 205 / 0.62);
                background: oklch(21% 0.014 205);
                color: oklch(96% 0.006 205);
                text-decoration: none;
                transition:
                    transform 160ms cubic-bezier(0.2, 0, 0, 1),
                    border-color 160ms cubic-bezier(0.2, 0, 0, 1),
                    background-color 160ms cubic-bezier(0.2, 0, 0, 1);
            }
            .login-provider:hover,
            .login-provider:focus-visible {
                transform: translateY(-1px);
                border-color: var(--ds-border-strong);
                background: oklch(24% 0.018 205);
                outline: none;
            }
            .login-provider--primary {
                min-height: 74px;
                border-color: var(--ds-border-strong);
                background: oklch(31% 0.15 286);
            }
            .login-provider--primary:hover,
            .login-provider--primary:focus-visible {
                border-color: var(--ds-border-strong);
                background: oklch(34% 0.15 286);
            }
            .login-provider--soon {
                opacity: 0.78;
                cursor: not-allowed;
            }
            .login-provider--soon:hover {
                transform: none;
                border-color: oklch(42% 0.018 205 / 0.62);
                background: oklch(21% 0.014 205);
            }
            .login-provider__icon--dark {
                border: 1px solid var(--ds-border);
                background: oklch(26% 0.014 205);
                padding: 9px;
            }
            .login-provider__icon--dark img {
                width: 24px;
                height: 24px;
                object-fit: contain;
            }
            .login-provider__badge {
                display: inline-flex;
                align-items: center;
                margin-left: 6px;
                padding: 2px 8px;
                border-radius: 999px;
                border: 1px solid oklch(46% 0.018 205 / 0.65);
                background: oklch(26% 0.014 205);
                color: oklch(82% 0.012 205);
                font-size: 0.72rem;
                font-weight: 500;
                vertical-align: middle;
            }
            .login-provider__icon {
                width: 42px;
                height: 42px;
                display: grid;
                place-items: center;
                overflow: hidden;
                border-radius: 12px;
                background: oklch(96% 0.006 205);
            }
            .login-provider__icon img {
                width: 42px;
                height: 42px;
                display: block;
            }
            .login-provider__icon--glyph {
                border: 1px solid var(--ds-border);
                background: oklch(26% 0.014 205);
                color: oklch(90% 0.01 205);
            }
            .login-provider__icon--glyph svg {
                width: 16px;
                height: 16px;
                display: block;
            }
            .login-provider__copy {
                display: grid;
                gap: 2px;
                min-width: 0;
            }
            .login-provider__copy strong {
                color: oklch(98% 0.004 205);
                font-size: 0.98rem;
            }
            .login-provider__copy small {
                color: oklch(82% 0.012 205);
                font-size: 0.8rem;
                line-height: 1.36;
            }
            .login-next-step {
                display: grid;
                gap: 14px;
                padding: 16px;
                border-radius: 16px;
                border: 1px solid oklch(42% 0.018 205 / 0.58);
                background: oklch(19% 0.014 205);
            }
            .login-next-step[data-locked="true"] {
                opacity: 0.72;
            }
            .login-next-options {
                display: grid;
                grid-template-columns: repeat(3, minmax(0, 1fr));
                gap: 10px;
            }
            .login-next-option {
                min-height: 112px;
                display: grid;
                align-content: start;
                gap: 8px;
                padding: 13px;
                border-radius: 12px;
                border: 1px solid oklch(42% 0.018 205 / 0.58);
                background: oklch(22% 0.014 205);
                color: oklch(96% 0.006 205);
                text-align: left;
                font: inherit;
                cursor: pointer;
            }
            .login-next-option:hover,
            .login-next-option:focus-visible,
            .login-next-option.is-selected {
                border-color: var(--ds-border-strong);
                background: oklch(27% 0.014 205);
                outline: none;
            }
            .login-next-option:disabled {
                cursor: not-allowed;
            }
            .login-next-option strong {
                font-size: 0.96rem;
            }
            .login-next-option small {
                color: oklch(78% 0.012 205);
                font-size: 0.78rem;
                line-height: 1.38;
            }
            .login-next-actions {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 12px;
                flex-wrap: wrap;
            }
            .login-next-actions .apply-button,
            .login-next-actions .ghost-button {
                min-height: 42px;
            }
            .login-inline-alert {
                display: grid;
                gap: 3px;
                padding: 12px 13px;
                border-radius: 12px;
                border: 1px solid oklch(72% 0.16 65 / 0.34);
                background: oklch(72% 0.16 65 / 0.1);
            }
            .login-inline-alert strong {
                color: oklch(92% 0.08 70);
            }
            .login-inline-alert span {
                color: oklch(82% 0.03 70);
                font-size: 0.86rem;
                line-height: 1.42;
            }
            .login-account-row {
                display: flex;
                gap: 10px;
                flex-wrap: wrap;
            }
            .login-account-row .apply-button,
            .login-account-row .search-button,
            .login-account-row .ghost-button {
                min-height: 42px;
            }
            .login-status {
                min-height: 20px;
                margin: 0;
                color: oklch(78% 0.12 174);
                font-size: 0.84rem;
            }
            @media (max-width: 760px) {
                .login-shell {
                    grid-template-columns: 1fr;
                }
                .login-brand-panel {
                    min-height: auto;
                    border-right: 0;
                    border-bottom: 1px solid oklch(42% 0.018 205 / 0.46);
                }
                .login-stage-list {
                    grid-template-columns: 1fr 1fr;
                }
                .login-next-options {
                    grid-template-columns: 1fr;
                }
            }
            @media (max-width: 480px) {
                .login-dialog-page main {
                    padding: 14px;
                }
                .login-stage-list {
                    grid-template-columns: 1fr;
                }
                .login-section__header,
                .login-next-actions {
                    display: grid;
                }
            }
        </style>
    `;

    const activeNextStep = isAuthenticated
        ? `
            <section class="login-next-step" aria-label="Next step onboarding">
                <div class="login-section__header">
                    <div>
                        <p class="login-eyebrow">Next step</p>
                        <h2>Choose your workspace path</h2>
                    </div>
                    <span class="login-step-pill">Step 2 of 2</span>
                </div>
                <p>Set the onboarding path that decides what VinDevs shows you first. You can change this later.</p>
                ${renderOnboardingOptions(false)}
                <div class="login-next-actions">
                    <p class="login-status" data-onboarding-status>Select a path to continue.</p>
                    <button class="apply-button" type="button" data-onboarding-continue disabled>Continue</button>
                </div>
            </section>
        `
        : `
            <section class="login-next-step" data-locked="true" aria-label="Next step onboarding preview">
                <div class="login-section__header">
                    <div>
                        <p class="login-eyebrow">Next step</p>
                        <h2>Onboarding unlocks after sign-in</h2>
                    </div>
                    <span class="login-step-pill">Step 2 of 2</span>
                </div>
                <p>After Discord sign-in, choose Creator, Buyer, or Both so the workspace starts in the right place.</p>
                ${renderOnboardingOptions(true)}
            </section>
        `;

    const body = `
        ${loginStyles}
        <section class="login-shell" aria-label="VinDevs sign in">
            <aside class="login-brand-panel">
                <div class="login-brand-lockup">
                    <span class="login-brand-mark" aria-hidden="true">
                        <img src="/assets/brand/mark.svg" alt="" />
                    </span>
                    <div>
                        <h1>VinDevs</h1>
                        <p>One account for marketplace trust, portfolios, purchases, and creator operations.</p>
                    </div>
                </div>
                <ol class="login-stage-list" aria-label="Sign-in stages">
                    <li>
                        <b>1</b>
                        <span><strong>Sign in</strong>Discord is the recommended identity provider.</span>
                    </li>
                    <li>
                        <b>2</b>
                        <span><strong>Next step</strong>Choose your onboarding path after sign-in.</span>
                    </li>
                </ol>
            </aside>
            <div class="login-panel">
                ${
                    isAuthenticated && sessionUser
                        ? `
                            <section class="login-section" aria-label="Signed in account">
                                <div class="login-section__header">
                                    <div>
                                        <p class="login-eyebrow">Account</p>
                                        <h2>Signed in as ${escapeHtml(sessionUser.username)}</h2>
                                    </div>
                                    <span class="login-step-pill">Step 1 complete</span>
                                </div>
                                <p>
                                    Signed in with ${escapeHtml(sessionUser.authProvider ?? "")}.
                                    ${
                                        marketplaceReady
                                            ? " Discord marketplace access is ready."
                                            : " Connect Discord when you need marketplace access."
                                    }
                                </p>
                                <div class="login-account-row">
                                    ${
                                        marketplaceReady
                                            ? `<a class="apply-button" href="/marketplace">Browse marketplace</a>`
                                            : `<a class="apply-button" href="${escapeHtml(
                                                  getMarketplaceDiscordLoginUrl(
                                                      "/marketplace"
                                                  )
                                              )}">Connect Discord</a>`
                                    }
                                    <a class="search-button" href="/profile">Open profile</a>
                                    <a class="ghost-button" href="/login/logout" data-logout-open>Log out</a>
                                </div>
                            </section>
                            ${activeNextStep}
                        `
                        : `
                            <section class="login-section" aria-label="Sign in providers">
                                <div class="login-section__header">
                                    <div>
                                        <p class="login-eyebrow">Sign in</p>
                                        <h2>Sign in to VinDevs</h2>
                                    </div>
                                    <span class="login-step-pill">Step 1 of 2</span>
                                </div>
                                <p>Use Discord for the smoothest setup. Google and GitHub are available as alternate sign-in methods.</p>
                                <div class="login-provider-list">
                                    ${PROVIDERS.map(renderProviderButton).join("")}
                                </div>
                                <div class="login-provider-list" style="margin-top:14px;border-top:1px solid rgba(194,205,220,.12);padding-top:16px">
                                    <a class="login-provider" href="/vinauth/login">
                                        <span class="login-provider__icon login-provider__icon--glyph" aria-hidden="true">${STREAMLINE_ICONS.guilds}</span>
                                        <span class="login-provider__copy">
                                            <strong>Business account sign-in</strong>
                                            <small>Sign in to an organization with an email and password (VinAuth), no Discord required.</small>
                                        </span>
                                    </a>
                                    <a class="login-provider" href="/vinauth/register">
                                        <span class="login-provider__icon login-provider__icon--glyph" aria-hidden="true">${UI_ICONS.plus}</span>
                                        <span class="login-provider__copy">
                                            <strong>Create an organization</strong>
                                            <small>Register a business, agency, or studio to hire freelancers and studios in the marketplace.</small>
                                        </span>
                                    </a>
                                </div>
                                ${providerRecovery}
                            </section>
                            ${activeNextStep}
                        `
                }
            </div>
        </section>
        <script>
            (() => {
                const options = Array.from(document.querySelectorAll("[data-onboarding-intent]:not(:disabled)"));
                const continueButton = document.querySelector("[data-onboarding-continue]");
                const status = document.querySelector("[data-onboarding-status]");
                let selected = null;
                let nextHref = "/";

                const setStatus = (message, tone = "info") => {
                    if (!status) return;
                    status.textContent = message;
                    status.style.color = tone === "error" ? "oklch(72% 0.15 25)" : tone === "success" ? "oklch(78% 0.12 174)" : "oklch(78% 0.012 205)";
                };

                options.forEach((option) => {
                    option.addEventListener("click", () => {
                        options.forEach((node) => node.classList.remove("is-selected"));
                        option.classList.add("is-selected");
                        selected = option.getAttribute("data-onboarding-intent");
                        nextHref = option.getAttribute("data-next-href") || "/";
                        if (continueButton) continueButton.disabled = false;
                        setStatus("Ready to continue as " + (option.querySelector("strong")?.textContent || "selected path") + ".");
                    });
                });

                continueButton?.addEventListener("click", async () => {
                    if (!selected) return;
                    continueButton.disabled = true;
                    setStatus("Saving onboarding path...");
                    try {
                        const response = await fetch("/api/profile/onboarding", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            credentials: "same-origin",
                            body: JSON.stringify({ intent: selected }),
                        });
                        const payload = await response.json().catch(() => null);
                        if (!response.ok || !payload?.success) {
                            throw new Error(payload?.error || "Unable to save onboarding path.");
                        }
                        setStatus("Onboarding path saved.", "success");
                        window.location.href = nextHref;
                    } catch (error) {
                        continueButton.disabled = false;
                        setStatus(error?.message || "Unable to save onboarding path.", "error");
                    }
                });
            })();
        </script>
        <script type="application/json" id="login-provider-seed">${serializeJsonForScript(
            PROVIDERS.map(({ key, label, logo, primary, comingSoon }) => ({
                key,
                label,
                logo,
                primary: Boolean(primary),
                comingSoon: Boolean(comingSoon),
            }))
        )}</script>
    `;

    return res.send(
        renderPage({ ...shell, body })
    );
}
