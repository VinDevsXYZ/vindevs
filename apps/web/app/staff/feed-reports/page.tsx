import type { FeedReportsView } from "@contracts/home";
import { AppLink } from "../../../components/app-link";
import { SiteHeader } from "../../../components/site-header";
import { getView } from "../../../lib/view-api";
import { ReportReview } from "./report-review";

export const metadata = {
    title: "Feed reports",
    robots: { index: false, follow: false },
};

export default async function FeedReportsPage() {
    const { data } = await getView<FeedReportsView>("/staff/feed-reports");
    return (
        <>
            <SiteHeader signedIn returnTo="/staff/feed-reports" />
            <main className="mx-auto grid max-w-[68ch] gap-4 px-4 py-6 sm:px-8">
                <AppLink
                    className="legal-link w-fit min-h-(--vd-target) content-center text-sm"
                    href="/staff/discovery"
                >
                    Back to Discovery manager
                </AppLink>
                <h1>Feed reports</h1>
                <p className="text-sm text-ink-muted">
                    Review what was reported and decide whether the post should
                    stay visible.
                </p>
                {data.reports.length ? (
                    data.reports.map((report) => (
                        <ReportReview
                            key={report.id}
                            report={report}
                            csrfToken={data.csrfToken}
                        />
                    ))
                ) : (
                    <p className="rounded-lg border border-line bg-surface p-4 text-sm">
                        No feed reports to review.
                    </p>
                )}
            </main>
        </>
    );
}
