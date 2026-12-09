export default function WorkspaceLoading() {
    return (
        <main className="vd-shell-width vd-page" aria-busy="true" aria-label="Loading workspace">
            <div className="grid gap-3">
                <div className="vd-skeleton h-8 w-52" />
                <div className="vd-skeleton h-4 w-80 max-w-full" />
            </div>
            <div className="grid gap-4 md:grid-cols-3">
                {[0, 1, 2].map((key) => (
                    <div key={key} className="vd-card grid gap-3 p-4">
                        <div className="vd-skeleton h-5 w-32" />
                        <div className="vd-skeleton h-8 w-20" />
                        <div className="vd-skeleton h-4 w-full" />
                    </div>
                ))}
            </div>
        </main>
    );
}
