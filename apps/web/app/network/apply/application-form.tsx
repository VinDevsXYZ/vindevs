"use client";

import {
    useActionState,
    useEffect,
    useRef,
    useState,
    type FocusEvent,
} from "react";
import type { NetworkApplyData } from "@contracts/network";
import { VdIcon } from "../../../components/icons";
import { submitApplication, type ApplicationFormState } from "./actions";

const initialState: ApplicationFormState = { values: {}, attempts: 0 };
const inputStyle =
    "auth-field w-full rounded-md border border-control-line bg-canvas px-3 text-base text-ink";

type InviteCheck = {
    ok: boolean;
    unavailable?: boolean;
    error?: string;
    guildName?: string;
    memberCount?: number;
    isVerified?: boolean;
    isPartnered?: boolean;
};

function ApplicationField({
    name,
    label,
    help,
    required,
    maxLength,
    long,
    state,
    value,
    onBlur,
    onValueChange,
}: {
    name: string;
    label: string;
    help?: string;
    required?: boolean;
    maxLength: number;
    long?: boolean;
    state: ApplicationFormState;
    value?: string;
    onBlur?: (event: FocusEvent<HTMLInputElement>) => void;
    onValueChange?: (next: string) => void;
}) {
    const id = `apply-${name}`;
    const error = state.errors?.[name];
    const describedBy = [help && `${id}-help`, error && `${id}-error`]
        .filter(Boolean)
        .join(" ");
    const controlledProps =
        value !== undefined
            ? {
                  value,
                  onChange: (
                      e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
                  ) => onValueChange?.(e.target.value),
              }
            : {
                  defaultValue: state.values[name] ?? "",
              };

    return (
        <div className="grid gap-2">
            <label htmlFor={id} className="text-sm font-semibold">
                {label}
                {required ? " *" : null}
            </label>
            {help && (
                <p id={`${id}-help`} className="text-sm text-ink-muted">
                    {help}
                </p>
            )}
            {long ? (
                <textarea
                    id={id}
                    name={name}
                    required={required}
                    maxLength={maxLength}
                    aria-describedby={describedBy || undefined}
                    aria-invalid={Boolean(error) || undefined}
                    className={`${inputStyle} py-2`}
                    rows={4}
                    {...controlledProps}
                />
            ) : (
                <input
                    id={id}
                    name={name}
                    required={required}
                    maxLength={maxLength}
                    aria-describedby={describedBy || undefined}
                    aria-invalid={Boolean(error) || undefined}
                    className={`${inputStyle} min-h-(--vd-target)`}
                    type="text"
                    onBlur={onBlur}
                    {...controlledProps}
                    onChange={(e) => {
                        if (value !== undefined) {
                            onValueChange?.(e.target.value);
                        } else {
                            onValueChange?.(e.target.value);
                        }
                    }}
                />
            )}
            {error && (
                <p
                    id={`${id}-error`}
                    className="text-sm text-[var(--vd-danger-text)]"
                >
                    {error}
                </p>
            )}
        </div>
    );
}

const STEP_LABELS = [
    "Server link",
    "Membership",
    "Rules & team",
    "Review",
] as const;

export function ApplicationForm({
    data,
    permalink,
}: {
    data: NetworkApplyData;
    permalink: string;
}) {
    const [state, action, pending] = useActionState(
        submitApplication,
        initialState,
        permalink,
    );
    const notice = useRef<HTMLParagraphElement>(null);
    const [step, setStep] = useState(1);
    const [selectedKind, setSelectedKind] = useState<"GUILD" | "PARTNER">(
        (state.values.kind ?? data.kind) === "PARTNER" ? "PARTNER" : "GUILD",
    );
    const [inviteUrl, setInviteUrl] = useState(state.values.inviteUrl ?? "");
    const [communityName, setCommunityName] = useState(
        state.values.communityName ?? "",
    );
    const [checkingInvite, setCheckingInvite] = useState(false);
    const [inviteStatus, setInviteStatus] = useState<{
        message: string;
        facts?: string[];
        ok?: boolean;
    } | null>(null);
    const requestRef = useRef<AbortController | null>(null);
    const lastChecked = useRef("");

    const questions = [
        ...data.questions,
        ...(selectedKind === "PARTNER" ? data.partnerQuestions ?? [] : []),
    ];

    useEffect(() => {
        if (!state.attempts) return;
        notice.current?.focus();
        const errKeys = Object.keys(state.errors ?? {});
        if (errKeys.some((k) => k === "inviteUrl" || k === "communityName")) {
            setStep(1);
        } else if (errKeys.includes("kind")) {
            setStep(2);
        } else if (
            errKeys.some(
                (k) =>
                    k === "rulesUrl" ||
                    k === "rulesSummary" ||
                    k.startsWith("responses."),
            )
        ) {
            setStep(3);
        } else if (errKeys.includes("acceptedRules")) {
            setStep(4);
        }
    }, [state.attempts, state.errors]);

    useEffect(() => () => requestRef.current?.abort(), []);

    async function checkInvite(rawValue: string) {
        const clean = rawValue.trim();
        if (!clean || clean === lastChecked.current) return;
        lastChecked.current = clean;
        requestRef.current?.abort();
        const controller = new AbortController();
        requestRef.current = controller;
        setCheckingInvite(true);
        setInviteStatus({ message: "Gathering server info from Discord…" });
        try {
            const headers: Record<string, string> = {
                "Content-Type": "application/json",
            };
            if (data.csrfToken) headers["x-csrf-token"] = data.csrfToken;
            const response = await fetch("/api/network/invite-check", {
                method: "POST",
                headers,
                body: JSON.stringify({ inviteUrl: clean }),
                signal: controller.signal,
            });
            const result: { invite?: InviteCheck; error?: string } =
                await response.json();
            if (controller.signal.aborted) return;
            const invite = result.invite;
            if (!response.ok || !invite) {
                setInviteStatus({
                    message: result.error || "Could not inspect this invite.",
                    ok: false,
                });
            } else if (invite.unavailable) {
                setInviteStatus({
                    message:
                        "Discord is unreachable right now. Enter your server name manually below.",
                    ok: false,
                });
            } else if (!invite.ok) {
                setInviteStatus({
                    message: invite.error || "Invite did not resolve.",
                    ok: false,
                });
            } else {
                if (invite.guildName) {
                    setCommunityName((prev) => prev.trim() || invite.guildName!);
                }
                const facts = [
                    invite.guildName,
                    typeof invite.memberCount === "number"
                        ? `${invite.memberCount.toLocaleString()} members`
                        : undefined,
                    invite.isVerified ? "Discord verified" : undefined,
                    invite.isPartnered ? "Discord partnered" : undefined,
                ].filter((fact): fact is string => Boolean(fact));
                setInviteStatus({
                    message: "Server details gathered automatically",
                    facts,
                    ok: true,
                });
            }
        } catch {
            if (!controller.signal.aborted) {
                setInviteStatus({
                    message: "Could not inspect this invite.",
                    ok: false,
                });
            }
        } finally {
            if (!controller.signal.aborted) setCheckingInvite(false);
        }
    }

    return (
        <form
            action={action}
            noValidate
            aria-busy={pending}
            className="max-w-3xl grid gap-5"
        >
            <div className="grid gap-2">
                <div className="flex items-center justify-between text-xs text-ink-muted">
                    <span>
                        Step {step} of {STEP_LABELS.length} ·{" "}
                        <strong className="text-ink">
                            {STEP_LABELS[step - 1]}
                        </strong>
                    </span>
                    <div className="flex items-center gap-1.5">
                        {STEP_LABELS.map((label, idx) => (
                            <button
                                key={label}
                                type="button"
                                onClick={() => setStep(idx + 1)}
                                className={`h-2 w-8 rounded-full transition ${
                                    idx + 1 <= step
                                        ? "bg-accent"
                                        : "bg-canvas-subtle"
                                }`}
                                aria-label={`Go to step ${idx + 1}: ${label}`}
                            />
                        ))}
                    </div>
                </div>
            </div>

            {state.message && (
                <p
                    role="alert"
                    tabIndex={-1}
                    ref={notice}
                    className="auth-error rounded-lg border p-4"
                >
                    {state.message}
                </p>
            )}

            <fieldset
                aria-label="Your application"
                disabled={pending}
                className="vd-card grid min-w-0 gap-5 p-5"
            >
                <input
                    type="hidden"
                    name="_csrf"
                    value={data.csrfToken ?? ""}
                />

                {/* Step 1: Gather from Discord invite */}
                <div className={step === 1 ? "grid gap-4" : "hidden"}>
                    <div className="grid gap-1">
                        <h2 className="!text-lg">
                            1. Paste your Discord server invite link
                        </h2>
                        <p className="text-sm text-ink-muted">
                            We gather your server name, member count, and verification status automatically so you do not have to re-type them.
                        </p>
                    </div>
                    <div className="grid gap-2">
                        <ApplicationField
                            name="inviteUrl"
                            label="Discord invite link or code"
                            help="Use a permanent discord.gg link."
                            required
                            maxLength={data.limits.inviteUrl}
                            state={state}
                            value={inviteUrl}
                            onValueChange={(next) => {
                                setInviteUrl(next);
                                lastChecked.current = "";
                                setInviteStatus(null);
                            }}
                            onBlur={(e) => void checkInvite(e.currentTarget.value)}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                disabled={!inviteUrl.trim() || checkingInvite}
                                onClick={() => void checkInvite(inviteUrl)}
                                className="vd-quiet-button"
                            >
                                <VdIcon name="search" size={14} />
                                <span>
                                    {checkingInvite
                                        ? "Gathering…"
                                        : "Gather server info"}
                                </span>
                            </button>
                        </div>
                    </div>

                    {inviteStatus && (
                        <div
                            role="status"
                            className={`rounded-md border p-3 text-sm ${
                                inviteStatus.ok
                                    ? "border-(--vd-success-border) bg-(--vd-success-surface) text-(--vd-success-text)"
                                    : "border-line-subtle bg-canvas-subtle text-ink-muted"
                            }`}
                        >
                            <p className="font-medium">{inviteStatus.message}</p>
                            {inviteStatus.facts && inviteStatus.facts.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-2 text-xs">
                                    {inviteStatus.facts.map((fact) => (
                                        <span
                                            key={fact}
                                            className="rounded-full border border-current/25 px-2.5 py-0.5"
                                        >
                                            {fact}
                                        </span>
                                    ))}
                                </div>
                            )}
                        </div>
                    )}

                    <ApplicationField
                        name="communityName"
                        label="Community name"
                        help="Auto-filled from your Discord invite, or edit manually."
                        required
                        maxLength={data.limits.communityName}
                        state={state}
                        value={communityName}
                        onValueChange={setCommunityName}
                    />
                </div>

                {/* Step 2: Membership tier */}
                <div className={step === 2 ? "grid gap-4" : "hidden"}>
                    <div className="grid gap-1">
                        <h2 className="!text-lg">
                            2. Choose how you want to join
                        </h2>
                        <p className="text-sm text-ink-muted">
                            Pick free Guild membership or apply for Partner status.
                        </p>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                        {(["GUILD", "PARTNER"] as const).map((tier) => {
                            const active = selectedKind === tier;
                            return (
                                <label
                                    key={tier}
                                    className={`flex cursor-pointer items-start gap-3 rounded-lg border p-4 text-sm transition ${
                                        active
                                            ? "border-accent bg-accent-surface/35"
                                            : "border-line-subtle bg-canvas-subtle hover:border-line"
                                    }`}
                                >
                                    <input
                                        type="radio"
                                        name="kind"
                                        value={tier}
                                        checked={active}
                                        onChange={() => setSelectedKind(tier)}
                                        className="mt-1 size-4 accent-(--vd-accent-solid)"
                                    />
                                    <div className="grid gap-1">
                                        <strong className="text-ink">
                                            {data.kinds[tier]}
                                        </strong>
                                        <span className="text-xs text-ink-muted">
                                            {tier === "GUILD"
                                                ? "Free · Listed in directory with synced network badges."
                                                : "Reviewed for quality · Partner subscription offered if approved."}
                                        </span>
                                    </div>
                                </label>
                            );
                        })}
                    </div>
                </div>

                {/* Step 3: Remaining questions that cannot be gathered */}
                <div className={step === 3 ? "grid gap-4" : "hidden"}>
                    <div className="grid gap-1">
                        <h2 className="!text-lg">
                            3. Tell us what we could not gather from the invite
                        </h2>
                        <p className="text-sm text-ink-muted">
                            Just a few quick questions about how you run and moderate your server.
                        </p>
                    </div>
                    <ApplicationField
                        name="rulesUrl"
                        label="Link to your published rules"
                        help="Optional Discord channel link or webpage."
                        maxLength={data.limits.rulesUrl}
                        state={state}
                    />
                    <ApplicationField
                        name="rulesSummary"
                        label="How do you enforce your rules?"
                        help="Briefly explain who moderates and how issues are handled."
                        required
                        long
                        maxLength={data.limits.rulesSummary}
                        state={state}
                    />
                    {questions.map(({ key: qKey, ...question }) => (
                        <ApplicationField
                            key={qKey}
                            {...question}
                            name={`responses.${qKey}`}
                            state={state}
                        />
                    ))}
                </div>

                {/* Step 4: Review & accept */}
                <div className={step === 4 ? "grid gap-4" : "hidden"}>
                    <div className="grid gap-1">
                        <h2 className="!text-lg">4. Review & submit</h2>
                        <p className="text-sm text-ink-muted">
                            Network rules version {data.rulesVersion}
                        </p>
                    </div>
                    <div className="grid gap-1 rounded-md border border-line-subtle bg-canvas-subtle p-3 text-sm">
                        <span>
                            <strong>Server:</strong>{" "}
                            {communityName || "Not set yet"} (
                            {data.kinds[selectedKind]})
                        </span>
                        <span className="text-xs text-ink-muted truncate">
                            Invite: {inviteUrl || "Missing"}
                        </span>
                    </div>
                    <ol className="grid list-decimal gap-2.5 pl-5 text-sm">
                        {data.rules.map(({ key, title, detail }) => (
                            <li key={key}>
                                <strong className="text-ink">{title}</strong>
                                <p className="text-xs text-ink-muted">
                                    {detail}
                                </p>
                            </li>
                        ))}
                    </ol>
                    <label className="flex min-h-(--vd-target) cursor-pointer items-start gap-3 rounded-md border border-line-subtle bg-canvas-subtle p-3 text-sm">
                        <input
                            type="checkbox"
                            name="acceptedRules"
                            value="1"
                            className="mt-1 size-4 shrink-0 accent-(--vd-accent-solid)"
                            required
                            defaultChecked={Boolean(state.values.acceptedRules)}
                        />
                        <span>
                            I have read the network rules and can accept them on
                            behalf of this community.
                        </span>
                    </label>
                    {state.errors?.acceptedRules && (
                        <p className="text-sm text-[var(--vd-danger-text)]">
                            {state.errors.acceptedRules}
                        </p>
                    )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-subtle pt-4">
                    {step > 1 ? (
                        <button
                            type="button"
                            onClick={() => setStep((s) => Math.max(1, s - 1))}
                            className="vd-quiet-button"
                        >
                            Back
                        </button>
                    ) : (
                        <span />
                    )}
                    {step < STEP_LABELS.length ? (
                        <button
                            type="button"
                            onClick={() =>
                                setStep((s) =>
                                    Math.min(STEP_LABELS.length, s + 1),
                                )
                            }
                            className="vd-primary inline-flex min-h-(--vd-target) items-center px-5 text-sm font-semibold"
                        >
                            Continue
                        </button>
                    ) : (
                        <button
                            type="submit"
                            disabled={pending}
                            className="vd-primary inline-flex min-h-(--vd-target) items-center px-5 text-sm font-semibold"
                        >
                            {pending
                                ? "Submitting application…"
                                : "Submit application"}
                        </button>
                    )}
                </div>
            </fieldset>
        </form>
    );
}
