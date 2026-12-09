import { VinAuthPage } from "../../../components/vinauth-page";
import { getView } from "../../../lib/view-api";

export const metadata = {
    title: "Organization sign in",
    robots: { index: false, follow: false },
};

export default async function Page({
    searchParams,
}: {
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const path = "/vinauth/login";
    const query = new URLSearchParams();
    for (const [name, values] of Object.entries(await searchParams)) {
        for (const value of [values].flat())
            if (value !== undefined) query.append(name, value);
    }
    const { shell, data } = await getView<{
        redirect: string;
        error?: string;
        notice?: string;
    }>(path, query.size ? `?${query}` : "");
    return (
        <VinAuthPage
            path={path}
            signedIn={Boolean(shell.sessionUser)}
            mode={{ type: "login", ...data }}
        />
    );
}
