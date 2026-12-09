import { Prisma, logPrismaError } from "@utils/prisma";
import type { HomeNews } from "@contracts/home";

export type NewsCategory = "NEWS" | "UPDATE" | "EVENT";
export type SocialKind = "SOCIAL" | "SPONSOR";

export type NewsPostRecord = {
    id: string;
    title: string;
    body: string;
    highlights: string[];
    category: NewsCategory;
    pinned: boolean;
    published: boolean;
    authorId: string | null;
    sourceName?: string | null;
    sourceUrl?: string | null;
    publishedAt?: Date | null;
    createdAt: Date;
    updatedAt: Date;
};

// Older NewsPost rows predate the highlights column; coerce missing/invalid
// values to an empty list so callers can rely on an array.
const normalizeNewsRow = (row: any): NewsPostRecord => ({
    ...(row as NewsPostRecord),
    highlights: Array.isArray(row?.highlights)
        ? row.highlights.filter(
              (item: unknown): item is string => typeof item === "string"
          )
        : [],
});

export function newsSourceUrl(value: string): string | null {
    try {
        const url = new URL(value);
        return url.protocol === "https:" && !url.username && !url.password
            ? url.href
            : null;
    } catch {
        return null;
    }
}

export function toPublicNews(post: NewsPostRecord): HomeNews<Date> {
    const { id, title, body, highlights, category, createdAt, publishedAt } = post;
    const url = post.sourceUrl ? newsSourceUrl(post.sourceUrl) : null;
    return {
        id, title, body, highlights, category, createdAt, publishedAt,
        source: url && post.sourceName ? { name: post.sourceName, url } : null,
    };
}

export type SocialLinkRecord = {
    id: string;
    platform: string;
    label: string;
    url: string;
    handle: string | null;
    kind: SocialKind;
    metricLabel: string | null;
    metricValue: string | null;
    accent: string | null;
    description: string | null;
    avatarUrl: string | null;
    bannerUrl: string | null;
    position: number;
    enabled: boolean;
};

export const listNews = async (limit = 8): Promise<NewsPostRecord[]> => {
    try {
        const rows = await Prisma.newsPost.findMany({
            where: { published: true },
            orderBy: [{ pinned: "desc" }, { publishedAt: "desc" }, { createdAt: "desc" }],
            take: Math.max(1, Math.min(limit, 50)),
        });
        return rows.map(normalizeNewsRow);
    } catch (error) {
        logPrismaError("list news", error);
        return [];
    }
};

export const listAllNews = async (): Promise<NewsPostRecord[]> => {
    try {
        const rows = await Prisma.newsPost.findMany({
            orderBy: [{ pinned: "desc" }, { createdAt: "desc" }],
            take: 200,
        });
        return rows.map(normalizeNewsRow);
    } catch (error) {
        logPrismaError("list all news", error);
        return [];
    }
};

export const createNews = async (input: {
    title: string;
    body: string;
    highlights?: string[];
    category: NewsCategory;
    pinned: boolean;
    published: boolean;
    authorId: string | null;
    sourceName: string | null;
    sourceUrl: string | null;
}) => {
    return Prisma.newsPost.create({
        data: {
            ...input,
            highlights: input.highlights ?? [],
            publishedAt: input.published ? new Date() : null,
        },
    });
};

export const updateNews = async (
    id: string,
    input: Partial<{
        title: string;
        body: string;
        highlights: string[];
        category: NewsCategory;
        pinned: boolean;
        published: boolean;
        sourceName: string | null;
        sourceUrl: string | null;
    }>
) => {
    return Prisma.newsPost.update({ where: { id }, data: input });
};

export const publishNews = (id: string) =>
    Prisma.newsPost.updateMany({
        where: { id, published: false },
        data: { published: true, publishedAt: new Date() },
    });

export const deleteNews = async (id: string) => {
    return Prisma.newsPost.delete({ where: { id } });
};

export const listSocials = async (): Promise<SocialLinkRecord[]> => {
    try {
        const rows = await Prisma.socialLink.findMany({
            where: { enabled: true },
            orderBy: [{ kind: "asc" }, { position: "asc" }],
        });
        return rows as SocialLinkRecord[];
    } catch (error) {
        logPrismaError("list socials", error);
        return [];
    }
};

export const listAllSocials = async (): Promise<SocialLinkRecord[]> => {
    try {
        const rows = await Prisma.socialLink.findMany({
            orderBy: [{ kind: "asc" }, { position: "asc" }],
        });
        return rows as SocialLinkRecord[];
    } catch (error) {
        logPrismaError("list all socials", error);
        return [];
    }
};

export const createSocial = async (input: {
    platform: string;
    label: string;
    url: string;
    handle: string | null;
    kind: SocialKind;
    metricLabel: string | null;
    metricValue: string | null;
    accent: string | null;
    description: string | null;
    avatarUrl: string | null;
    bannerUrl: string | null;
    position: number;
}) => {
    return Prisma.socialLink.create({ data: input });
};

export const updateSocial = async (
    id: string,
    input: Partial<{
        platform: string;
        label: string;
        url: string;
        handle: string | null;
        kind: SocialKind;
        metricLabel: string | null;
        metricValue: string | null;
        accent: string | null;
        description: string | null;
        avatarUrl: string | null;
        bannerUrl: string | null;
        position: number;
        enabled: boolean;
    }>
) => {
    return Prisma.socialLink.update({ where: { id }, data: input });
};

export const deleteSocial = async (id: string) => {
    return Prisma.socialLink.delete({ where: { id } });
};

export const listAllSpectatorChannels = async () => {
    try {
        const rows = await Prisma.spectatorChannel.findMany({
            orderBy: { position: "asc" },
        });
        return rows;
    } catch (error) {
        logPrismaError("list spectator channels", error);
        return [];
    }
};

export const createSpectatorChannel = async (input: {
    guildId: string;
    channelId: string;
    label: string;
    position: number;
}) => {
    const existing = await Prisma.spectatorChannel.findFirst({
        where: { channelId: input.channelId },
        orderBy: { position: "asc" },
    });
    if (existing) {
        return Prisma.spectatorChannel.update({
            where: { id: existing.id },
            data: input,
        });
    }
    return Prisma.spectatorChannel.create({ data: input });
};

export const updateSpectatorChannel = async (
    id: string,
    input: Partial<{
        guildId: string;
        channelId: string;
        label: string;
        position: number;
        enabled: boolean;
    }>
) => {
    return Prisma.spectatorChannel.update({ where: { id }, data: input });
};

export const deleteSpectatorChannel = async (id: string) => {
    return Prisma.spectatorChannel.delete({ where: { id } });
};
