import { VinAuthPage } from "../../../../components/vinauth-page";
import { getView } from "../../../../lib/view-api";

export const metadata = {
    title: "Choose a new password",
    robots: { index: false, follow: false },
};

export default async function Page({
    params,
}: {
    params: Promise<{ token: string }>;
}) {
    const path = `/vinauth/reset/${encodeURIComponent((await params).token)}`;
    const { shell, data } = await getView<{ formAction: string }>(path);
    return (
        <VinAuthPage
            path={path}
            signedIn={Boolean(shell.sessionUser)}
            mode={{ type: "reset_password", action: data.formAction }}
        />
    );
}
