"use client";

import { useRef, useState, type ComponentProps, type FormEvent } from "react";
import { SelectField, type SelectOption } from "./select-field";

export type VinAuthFormMode =
    | { type: "login"; redirect: string; error?: string; notice?: string }
    | { type: "register"; kinds: readonly SelectOption[] }
    | { type: "request_reset" }
    | { type: "reset_password"; action: string };

type ActionReply = {
    success?: boolean;
    redirect?: string;
    error?: string;
    notice?: string;
    orgName?: string;
    verifyUrl?: string;
};

const primary =
    "vd-primary inline-flex min-h-(--vd-target) items-center justify-center rounded-md px-4 font-semibold";
const cancel =
    "legal-link inline-flex min-h-(--vd-target) items-center justify-center rounded-md border border-control-line px-4 text-sm font-medium";

function Field({
    label,
    ...input
}: ComponentProps<"input"> & { label: string }) {
    return (
        <label className="grid gap-2 text-sm font-medium">
            {label}
            <input
                {...input}
                className="auth-field min-h-(--vd-target) w-full rounded-md border border-control-line bg-canvas px-3 text-base text-ink"
            />
        </label>
    );
}

const copy = {
    login: [
        "Sign in to your organization",
        "Use your organization email and password.",
        "Sign in",
        "Signing in",
    ],
    register: [
        "Create an organization",
        "Register a business, agency, or studio account. You can add teammates after setup.",
        "Create organization",
        "Creating organization",
    ],
    request_reset: [
        "Reset your password",
        "Enter the work email you use for your organization account.",
        "Request password reset",
        "Requesting reset",
    ],
    reset_password: [
        "Choose a new password",
        "Set a new password for your organization account.",
        "Update password",
        "Updating password",
    ],
} as const;

const localPath = (target: string) => {
    const url = new URL(target, window.location.origin);
    if (url.origin !== window.location.origin)
        throw new Error("Unexpected navigation destination");
    return url.pathname + url.search + url.hash;
};

export function VinAuthForm({ mode }: { mode: VinAuthFormMode }) {
    const [error, setError] = useState(
        mode.type === "login" ? mode.error : undefined,
    );
    const [pending, setPending] = useState(false);
    const [outcome, setOutcome] = useState<ActionReply | null>(null);
    const submitting = useRef(false);
    const [title, description, label, pendingLabel] = copy[mode.type];
    const action =
        mode.type === "login"
            ? "/vinauth/login"
            : mode.type === "register"
              ? "/vinauth/register"
              : mode.type === "request_reset"
                ? "/vinauth/reset"
                : mode.action;

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (submitting.current) return;
        submitting.current = true;
        setPending(true);
        setError(undefined);
        const body = new URLSearchParams();
        for (const [name, value] of new FormData(event.currentTarget)) {
            if (typeof value === "string") body.append(name, value);
        }
        try {
            const response = await fetch(`/api${action}`, {
                method: "POST",
                headers: { Accept: "application/json" },
                body,
            });
            const reply: ActionReply = await response.json();
            if (!response.ok || !reply.success) {
                setError(
                    reply.error ||
                        "The request could not be completed. Try again.",
                );
                return;
            }
            if (mode.type === "register" && reply.verifyUrl) {
                setOutcome({ ...reply, verifyUrl: localPath(reply.verifyUrl) });
            } else if (reply.redirect) {
                window.location.assign(localPath(reply.redirect));
            } else if (mode.type === "request_reset" && reply.notice) {
                setOutcome(reply);
            } else {
                setError(
                    "VinDevs returned an incomplete response. Try signing in again.",
                );
            }
        } catch {
            setError(
                "VinDevs could not confirm the request. Check your connection before trying again.",
            );
        } finally {
            submitting.current = false;
            setPending(false);
        }
    }

    if (outcome) {
        return (
            <div className="grid gap-4">
                <h1
                    tabIndex={-1}
                    ref={(heading) => {
                        heading?.focus();
                    }}
                >
                    {outcome.verifyUrl
                        ? "Organization created"
                        : "Request received"}
                </h1>
                {outcome.verifyUrl ? (
                    <>
                        <p>
                            You’re signed in as the owner of{" "}
                            <strong>
                                {outcome.orgName || "your organization"}
                            </strong>
                            . Verify your email to finish setup.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            <a className={primary} href={outcome.verifyUrl}>
                                Verify email
                            </a>
                            <a className={cancel} href="/organizations">
                                Go to dashboard
                            </a>
                        </div>
                    </>
                ) : (
                    <>
                        <p>
                            Email delivery is currently unavailable. Contact
                            VinDevs support for help resetting your password.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            <a className={primary} href="/help">
                                Contact support
                            </a>
                            <a className={cancel} href="/vinauth/login">
                                Back to sign in
                            </a>
                        </div>
                    </>
                )}
            </div>
        );
    }

    return (
        <>
            <header className="mb-6 grid gap-2">
                <h1>{title}</h1>
                <p className="text-ink-muted">{description}</p>
            </header>
            {mode.type === "login" && mode.notice && (
                <p
                    role="status"
                    className="mb-4 rounded-md border border-line p-3 text-sm"
                >
                    {mode.notice}
                </p>
            )}
            {error && (
                <p
                    role="alert"
                    className="auth-error mb-4 rounded-md border p-3 text-sm"
                >
                    {error}
                </p>
            )}
            <form
                onSubmit={submit}
                action={action}
                method="post"
                aria-busy={pending}
            >
                {mode.type === "login" && (
                    <input
                        type="hidden"
                        name="redirect"
                        value={mode.redirect}
                    />
                )}
                <fieldset disabled={pending} className="grid gap-4">
                    {mode.type === "register" && (
                        <>
                            <Field
                                label="Organization name"
                                name="orgName"
                                autoComplete="organization"
                                required
                                maxLength={80}
                            />
                            <SelectField
                                label="Type"
                                name="kind"
                                options={mode.kinds}
                            />
                            <Field
                                label="Your name"
                                name="rep"
                                autoComplete="name"
                                maxLength={80}
                            />
                        </>
                    )}
                    {mode.type !== "reset_password" && (
                        <Field
                            label="Work email"
                            name="email"
                            type="email"
                            autoComplete="email"
                            required
                        />
                    )}
                    {mode.type !== "request_reset" && (
                        <Field
                            label={
                                mode.type === "reset_password"
                                    ? "New password"
                                    : "Password"
                            }
                            name="password"
                            type="password"
                            autoComplete={
                                mode.type === "login"
                                    ? "current-password"
                                    : "new-password"
                            }
                            minLength={mode.type === "login" ? undefined : 8}
                            aria-describedby={
                                mode.type === "login"
                                    ? undefined
                                    : "password-hint"
                            }
                            required
                        />
                    )}
                    {(mode.type === "register" ||
                        mode.type === "reset_password") && (
                        <p
                            className="-mt-2 text-sm text-ink-muted"
                            id="password-hint"
                        >
                            Use at least 8 characters.
                        </p>
                    )}
                    {mode.type === "reset_password" && (
                        <Field
                            label="Confirm password"
                            name="confirm"
                            type="password"
                            autoComplete="new-password"
                            minLength={8}
                            required
                        />
                    )}
                    <button className={primary} type="submit">
                        {pending ? pendingLabel : label}
                    </button>
                    {mode.type === "login" && (
                        <button
                            type="button"
                            disabled
                            aria-disabled="true"
                            className="inline-flex min-h-(--vd-target) w-full cursor-not-allowed items-center justify-between gap-3 rounded-full border border-line-subtle bg-canvas-subtle px-4 text-sm font-medium text-ink opacity-75"
                        >
                            <span className="flex items-center gap-2.5">
                                <img
                                    src="/brand-icons/steam.svg"
                                    alt=""
                                    width={18}
                                    height={18}
                                    className="size-[18px] object-contain"
                                />
                                <span>Continue with Steam</span>
                            </span>
                            <span className="rounded-full border border-line-subtle bg-surface px-2.5 py-0.5 text-xs font-medium text-ink-muted">
                                Soon
                            </span>
                        </button>
                    )}
                </fieldset>
            </form>
            <nav
                aria-label="Account options"
                className="mt-6 flex flex-wrap gap-2 border-t border-line pt-3"
            >
                {mode.type === "login" ? (
                    <>
                        <a
                            className="legal-link inline-flex min-h-(--vd-target) items-center px-2 text-sm"
                            href="/vinauth/reset"
                        >
                            Forgot password?
                        </a>
                        <a
                            className="legal-link inline-flex min-h-(--vd-target) items-center px-2 text-sm"
                            href="/vinauth/register"
                        >
                            Create an organization
                        </a>
                        <a
                            className="legal-link inline-flex min-h-(--vd-target) items-center px-2 text-sm"
                            href="/login"
                        >
                            Personal sign in
                        </a>
                    </>
                ) : (
                    <a
                        className="legal-link inline-flex min-h-(--vd-target) items-center px-2 text-sm"
                        href="/vinauth/login"
                    >
                        Back to sign in
                    </a>
                )}
            </nav>
        </>
    );
}
