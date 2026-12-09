export type HomeNews<DateValue = string> = {
    id: string;
    title: string;
    body: string;
    highlights: string[];
    category: "NEWS" | "UPDATE" | "EVENT";
    createdAt: DateValue;
    publishedAt?: DateValue | null;
    source?: { name: string; url: string } | null;
};

export type DeveloperNewsView = {
    posts: HomeNews[];
    unreadNotifications: number;
};

/**
 * A member-authored post. `author.name` and `author.avatarUrl` are already
 * redacted for a signed-out reader — the home page is public and indexable, so
 * a surface must render what it is given and never re-derive identity.
 */
export type HomeFeedPost = {
    id: string;
    body: string;
    createdAt: string;
    author: {
        name: string;
        avatarUrl: string;
        profileHref?: string | null;
        headline?: string | null;
        bio?: string | null;
        bannerUrl?: string | null;
        availability?: string | null;
        skills?: string[];
        portfolioSlug?: string | null;
        portfolioTitle?: string | null;
        followerCount?: number;
        /** No account id: this page is public, and the id is a snowflake. */
        isViewer: boolean;
    };
    likeCount: number;
    likedByViewer: boolean;
    followedByViewer: boolean;
    canDelete: boolean;
};

export type FeedReplyView = Pick<
    HomeFeedPost,
    "id" | "body" | "createdAt" | "author" | "canDelete"
> & {
    parentReplyId?: string | null;
};

export type FeedReportView = {
    id: string;
    postBody: string;
    reason: string;
    createdAt: string;
};

export type FeedReportsView = { reports: FeedReportView[]; csrfToken: string };

export type HomeViewData<DateValue = string> = {
    announcement: HomeNews<DateValue> | null;
    news: HomeNews<DateValue>[];
    usingFallback: boolean;
    posts: HomeFeedPost[];
    /** Null when signed out: there is nothing to post with and nothing to read. */
    viewer: {
        id: string;
        name: string;
        avatarUrl: string | null;
        headline?: string | null;
        csrfToken: string;
        unreadNotifications: number;
    } | null;
};
