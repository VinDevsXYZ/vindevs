import type { DeveloperNewsView } from "@contracts/home";
import { listNews, toPublicNews } from "@/services/DiscoveryService";
import { listUserNotifications } from "@/services/UserNotificationService";
import { HOME_FALLBACK_POSTS } from "..";
import type { ViewLoader } from "../_types";

type Data = Omit<DeveloperNewsView, "posts"> & {
    posts: ReturnType<typeof toPublicNews>[];
};

export const load: ViewLoader<Data> = async (ctx) => {
    const [posts, notifications] = await Promise.all([
        listNews(50),
        ctx.session ? listUserNotifications(ctx.session.user.id, 1) : null,
    ]);
    return {
        kind: "view",
        envelope: {
            shell: {
                title: "Developer news",
                description:
                    "Updates and events for people building on Roblox.",
                navActive: "/news",
                sessionUser: ctx.sessionUser,
                showStaffNav: ctx.showStaffNav,
            },
            data: {
                posts: (posts.length ? posts : HOME_FALLBACK_POSTS).map(
                    toPublicNews,
                ),
                unreadNotifications: notifications?.unread ?? 0,
            },
        },
    };
};
