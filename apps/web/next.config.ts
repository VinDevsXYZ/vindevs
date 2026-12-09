import type { NextConfig } from "next";
import { resolve } from "node:path";
import { backendOrigin } from "./lib/backend-origin";

const config: NextConfig = {
    distDir: "dist",
    outputFileTracingRoot: resolve(__dirname, "../.."),
    poweredByHeader: false,
    devIndicators: false,
    async rewrites() {
        const legacyFallback = process.env.VINDEVS_LEGACY_FALLBACK !== "0";
        const backendPaths = [
            "/api/:path*",
            "/media/:path*",
            "/__local-test/:path*",
            "/login",
            "/login/start",
            "/login/callback",
            "/login/logout",
            "/auth/:path*",
            "/profile/github/start",
            "/profile/github/callback",
            "/profile/google/start",
            "/profile/google/callback",
            "/vinauth/verify",
        ];
        return {
            beforeFiles: [
                ...backendPaths.map((source) => ({
                    source,
                    destination: backendOrigin + source,
                })),
            ],
            afterFiles: [],
            // Transitional preview keeps URLs for pages that still use Express.
            fallback: legacyFallback
                ? [
                      {
                          source: "/:path*",
                          destination: backendOrigin + "/:path*",
                      },
                  ]
                : [],
        };
    },
};

export default config;
