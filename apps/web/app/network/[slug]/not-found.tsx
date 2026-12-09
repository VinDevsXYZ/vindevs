export default function CommunityNotFound() {
    return (
        <main className="mx-auto flex max-w-prose flex-col items-start gap-4 px-4 py-12">
            <h1>No community is listed here</h1>
            <p>
                The community might have left the network. Browse active
                listings in the directory.
            </p>
            <a
                className="vd-primary inline-flex min-h-(--vd-target) items-center px-4 font-semibold"
                href="/network/directory"
            >
                Browse the community directory
            </a>
        </main>
    );
}
