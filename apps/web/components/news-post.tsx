import type { HomeNews } from "@contracts/home";

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
export const newsLabels = { NEWS: "News", UPDATE: "Update", EVENT: "Event" };

// Rendered on the server from the post's own timestamp, so there is no clock
// that can disagree between the markup and the browser.
export function newsDate(iso: string) {
    const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
    if (!Number.isFinite(days)) return "";
    if (days <= 0) return "Today";
    if (days === 1) return "Yesterday";
    if (days < 7) return `${days} days ago`;
    if (days < 31)
        return `${Math.floor(days / 7)} ${Math.floor(days / 7) === 1 ? "week" : "weeks"} ago`;
    return dateFormat.format(new Date(iso));
}

function Highlights({ post }: { post: HomeNews }) {
    const items = post.highlights.filter((item) => item.trim());
    if (!items.length) return null;
    return (
        <ul className="grid gap-2 border-t border-line-subtle pt-3 text-sm">
            {items.map((item, index) => {
                const [title, ...detail] = item.split("::");
                return (
                    <li key={index} className="grid gap-1">
                        <strong className="break-anywhere">
                            {title.trim()}
                        </strong>
                        {detail.length > 0 && (
                            <span className="text-ink-muted">
                                {detail.join("::").trim()}
                            </span>
                        )}
                    </li>
                );
            })}
        </ul>
    );
}

/** Platform news, in the same column as member posts but visibly from VinDevs. */
export function NewsPost({
    post,
    pinned,
}: {
    post: HomeNews;
    pinned?: boolean;
}) {
    const publishedAt = post.publishedAt ?? post.createdAt;
    const long = post.body.length > 420;
    return (
        <article
            id={`post-${post.id}`}
            className="grid gap-3 rounded-lg border border-line bg-surface p-4"
        >
            <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
                <img
                    src="/vindevs-mark.svg"
                    alt=""
                    width={40}
                    height={40}
                    className="size-10 shrink-0 rounded-full border border-line-subtle bg-canvas-subtle p-2"
                />
                <div className="grid min-w-0 gap-0.5">
                    <span className="break-anywhere font-semibold leading-tight">
                        {post.source?.name ?? "VinDevs"}
                    </span>
                    <span className="text-xs text-ink-muted">
                        {pinned && "Pinned - "}
                        {newsLabels[post.category]} -{" "}
                        <time dateTime={publishedAt}>
                            {newsDate(publishedAt)}
                        </time>
                    </span>
                </div>
            </div>
            <h2 className="!text-xl break-anywhere">{post.title}</h2>
            {long ? (
                <details className="grid gap-2">
                    <summary className="legal-contents-summary grid cursor-pointer gap-2">
                        <span className="line-clamp-3 max-w-prose whitespace-pre-line text-ink">
                            {post.body}
                        </span>
                        <span className="min-h-(--vd-target) content-center text-sm font-medium text-ink-muted">
                            see more
                        </span>
                    </summary>
                    <p className="max-w-prose whitespace-pre-line break-anywhere">
                        {post.body}
                    </p>
                </details>
            ) : (
                <p className="max-w-prose whitespace-pre-line break-anywhere">
                    {post.body}
                </p>
            )}
            <Highlights post={post} />
            {post.source && (
                <a
                    className="legal-link w-fit min-h-(--vd-target) content-center text-sm underline underline-offset-4"
                    href={post.source.url}
                >
                    Read the original update
                </a>
            )}
        </article>
    );
}
