import { VinAuthPage } from "../../../components/vinauth-page";
import { getView } from "../../../lib/view-api";

export const metadata = {
    title: "Create an organization",
    robots: { index: false, follow: false },
};

export default async function Page() {
    const path = "/vinauth/register";
    const { shell, data } = await getView<{
        kinds: Array<{ value: string; label: string }>;
    }>(path);
    return (
        <VinAuthPage
            path={path}
            signedIn={Boolean(shell.sessionUser)}
            mode={{ type: "register", kinds: data.kinds }}
        />
    );
}
