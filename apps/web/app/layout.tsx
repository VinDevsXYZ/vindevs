import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { CommandPalette } from "../components/command-palette";
import { RouteMotion } from "../components/route-motion";
import { NavigationProgress } from "../components/navigation-progress";
import { SiteFooter } from "../components/site-footer";
import "./globals.css";

const baseUrl = (process.env.WEB_BASEURL || "https://vindevs.xyz").replace(
    /\/+$/,
    "",
);

const description =
    "Developer tools, Game Ops telemetry, project workspaces, portfolios, and a hiring marketplace for teams shipping across Steam, Epic Games, Roblox, and indie platforms.";

export const metadata: Metadata = {
    metadataBase: new URL(baseUrl),
    title: { default: "VinDevs", template: "%s | VinDevs" },
    description,
    openGraph: {
        type: "website",
        siteName: "VinDevs",
        title: "VinDevs",
        description,
        url: baseUrl,
    },
    twitter: {
        card: "summary",
        title: "VinDevs",
        description,
    },
};

export default function RootLayout({ children }: { children: ReactNode }) {
    return (
        <html lang="en">
            <body className="flex min-h-dvh flex-col">
                <Suspense fallback={null}>
                    <NavigationProgress />
                    <RouteMotion />
                </Suspense>
                <div className="flex flex-1 flex-col">{children}</div>
                <SiteFooter />
                <CommandPalette />
            </body>
        </html>
    );
}
