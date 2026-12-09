import { VinAuthPage } from "../../../components/vinauth-page";
import { getView } from "../../../lib/view-api";

export const metadata = {
    title: "Reset password",
    robots: { index: false, follow: false },
};

export default async function Page() {
    const path = "/vinauth/reset";
    const { shell } = await getView<null>(path);
    return (
        <VinAuthPage
            path={path}
            signedIn={Boolean(shell.sessionUser)}
            mode={{ type: "request_reset" }}
        />
    );
}
