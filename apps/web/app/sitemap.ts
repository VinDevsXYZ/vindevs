import type { MetadataRoute } from "next";

const baseUrl = (process.env.WEB_BASEURL || "https://vindevs.xyz").replace(
    /\/+$/,
    "",
);

const publicRoutes = [
    "/",
    "/marketplace",
    "/marketplace/assets",
    "/marketplace/community",
    "/marketplace/talent",
    "/marketplace/studios",
    "/marketplace/hiring",
    "/portfolios",
    "/news",
    "/network",
    "/network/directory",
    "/skills",
    "/legal/terms",
    "/legal/privacy",
    "/legal/imprint",
];

export default function sitemap(): MetadataRoute.Sitemap {
    const lastModified = new Date();
    return publicRoutes.map((route) => ({
        url: `${baseUrl}${route}`,
        lastModified,
    }));
}
