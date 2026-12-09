import type { MetadataRoute } from "next";

const baseUrl = (process.env.WEB_BASEURL || "https://vindevs.xyz").replace(
    /\/+$/,
    "",
);

export default function robots(): MetadataRoute.Robots {
    return {
        rules: [
            {
                userAgent: "*",
                allow: "/",
                disallow: [
                    "/api/",
                    "/staff/",
                    "/vinauth/",
                    "/special-access/",
                    "/__local-test/",
                ],
            },
        ],
        sitemap: `${baseUrl}/sitemap.xml`,
    };
}
