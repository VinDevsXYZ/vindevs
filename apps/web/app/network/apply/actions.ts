"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { backendOrigin } from "../../../lib/backend-origin";

export type ApplicationFormState = {
    values: Record<string, string>;
    errors?: Record<string, string>;
    message?: string;
    attempts: number;
};

type ApplicationReply = {
    success?: boolean;
    error?: string;
    redirect?: string;
    fields?: Record<string, string>;
};

export async function submitApplication(
    previous: ApplicationFormState,
    form: FormData,
): Promise<ApplicationFormState> {
    const fields = [
        "kind",
        "communityName",
        "inviteUrl",
        "rulesUrl",
        "rulesSummary",
        "acceptedRules",
    ];
    const values: Record<string, string> = {};
    for (const [name, value] of form) {
        if (
            typeof value === "string" &&
            (fields.includes(name) || name.startsWith("responses."))
        ) {
            values[name] = value;
        }
    }
    const body = new URLSearchParams(values);
    const token = form.get("_csrf");
    if (typeof token === "string") body.set("_csrf", token);
    const cookie = (await headers()).get("cookie");
    const state = { values, attempts: previous.attempts + 1 };
    const unavailable =
        "VinDevs couldn’t confirm the submission. Check your application status before trying again.";

    let response: Response;
    let result: ApplicationReply;
    try {
        response = await fetch(new URL("/api/network/apply", backendOrigin), {
            method: "POST",
            cache: "no-store",
            redirect: "error",
            headers: cookie ? { cookie } : undefined,
            body,
        });
        result = await response.json();
    } catch {
        return { ...state, message: unavailable };
    }

    if (response.status === 401) {
        const path =
            values.kind === "PARTNER"
                ? "/network/apply?kind=partner"
                : "/network/apply";
        redirect(`/login?redirect=${encodeURIComponent(path)}`);
    }
    if (
        response.ok &&
        result.success &&
        result.redirect?.startsWith("/network/applications/")
    ) {
        redirect(result.redirect);
    }
    return {
        ...state,
        errors: result.fields,
        message: result.error ?? unavailable,
    };
}
