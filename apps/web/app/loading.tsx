export default function RootLoading() {
    return (
        <main className="vd-shell-width vd-page" aria-busy="true" aria-label="Loading page">
            <div className="vd-card grid gap-4 p-6">
                <div className="vd-skeleton h-8 w-64" />
                <div className="vd-skeleton h-4 w-full max-w-xl" />
                <div className="vd-skeleton h-10 w-36" />
            </div>
            <div className="vd-home-grid">
                <div className="vd-home-feed grid gap-4">
                    {[0, 1, 2].map((key) => (
                        <div key={key} className="vd-card grid gap-3 p-4">
                            <div className="flex items-center gap-3">
                                <div className="vd-skeleton size-10 rounded-full" />
                                <div className="grid gap-2">
                                    <div className="vd-skeleton h-4 w-32" />
                                    <div className="vd-skeleton h-3 w-16" />
                                </div>
                            </div>
                            <div className="vd-skeleton h-4 w-full" />
                            <div className="vd-skeleton h-4 w-3/4" />
                        </div>
                    ))}
                </div>
                <div className="vd-home-account vd-card grid gap-3 p-4">
                    <div className="vd-skeleton h-10 w-10 rounded-full" />
                    <div className="vd-skeleton h-4 w-28" />
                    <div className="vd-skeleton h-10 w-full" />
                </div>
                <div className="vd-home-news vd-card grid gap-3 p-4">
                    <div className="vd-skeleton h-5 w-36" />
                    <div className="vd-skeleton h-4 w-full" />
                    <div className="vd-skeleton h-4 w-5/6" />
                    <div className="vd-skeleton h-4 w-2/3" />
                </div>
            </div>
        </main>
    );
}
