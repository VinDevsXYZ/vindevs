import { SiteHeader } from "./site-header";
import { VinAuthForm, type VinAuthFormMode } from "./vinauth-form";

export function VinAuthPage({
    path,
    signedIn,
    mode,
}: {
    path: string;
    signedIn: boolean;
    mode: VinAuthFormMode;
}) {
    return (
        <>
            <SiteHeader returnTo={path} signedIn={signedIn} />
            <main
                id="main-content"
                className="mx-auto w-full max-w-[32rem] px-4 py-8 sm:py-12"
            >
                <div className="rounded-lg border border-line bg-surface p-4 sm:p-8">
                    <VinAuthForm mode={mode} />
                </div>
            </main>
        </>
    );
}
