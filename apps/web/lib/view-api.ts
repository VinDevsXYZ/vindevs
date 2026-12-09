import { cache } from "react";
import { headers } from "next/headers";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import { backendOrigin } from "./backend-origin";

type View<T> = {
    kind: "view";
    shell: {
        title: string;
        description?: string;
        seo?: { url?: string; robots?: string };
        sessionUser?: {
            username: string;
            avatarUrl?: string | null;
            organizations?: { slug: string; name: string }[];
        };
    };
    data: T;
};

export const getView = cache(
    async <T>(
        path: string,
        query = "",
        allowNotFound = false,
    ): Promise<View<T>> => {
        const cookie = (await headers()).get("cookie");
        const response = await fetch(
            new URL(`/api/view${path}${query}`, backendOrigin),
            {
                cache: "no-store",
                redirect: "error",
                headers: cookie ? { cookie } : undefined,
            },
        );
        if (allowNotFound && response.status === 404) notFound();
        if (!response.ok)
            throw new Error(`Could not load the view (${response.status})`);
        const view = (await response.json()) as
            | View<T>
            | { kind: "redirect"; location: string; status?: number };
        if (view.kind === "redirect") {
            if (
                !view.location.startsWith("/") ||
                view.location.startsWith("//") ||
                view.location.includes("\\")
            ) {
                throw new Error("Invalid view redirect");
            }
            if (view.status === 301 || view.status === 308)
                permanentRedirect(view.location);
            redirect(view.location);
        }
        if (view.kind !== "view" || !("data" in view) || !view.shell?.title) {
            throw new Error("Invalid view response");
        }
        return view;
    },
);
