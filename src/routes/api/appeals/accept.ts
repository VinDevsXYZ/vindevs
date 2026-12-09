import type { Request, Response } from "express";
import { removeBanByAppealId, removeBanById } from "@/community/bans";
import { logMessage } from "@utils/logger";
import { verifyAppealActionSignature } from "@/community/bans";

const escapeHtml = (value: string) =>
    value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");

const renderResult = (input: {
    title: string;
    message: string;
    tone?: "success" | "error" | "info";
}) => {
    const accent =
        input.tone === "success"
            ? "#16f59b"
            : input.tone === "error"
              ? "#ff7a7a"
              : "#8ed7ff";
    return `
        <!doctype html>
        <html lang="en">
            <head>
                <meta charset="utf-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
                <title>${escapeHtml(input.title)}</title>
                <script>
                    (() => {
                        let mode = "dark";
                        try { mode = localStorage.getItem("vindevs-color-mode") === "light" ? "light" : "dark"; }
                        catch { mode = "dark"; }
                        document.documentElement.setAttribute("data-color-mode", mode);
                    })();
                </script>
                <style>
                    :root {
                        color-scheme: dark;
                        --page-bg-a: rgba(72, 129, 180, 0.18);
                        --page-bg-b: linear-gradient(180deg, #0b0d11, #12161d);
                        --page-text: #f2f2f2;
                        --page-card: rgba(18, 24, 33, 0.94);
                        --page-line: rgba(255,255,255,0.08);
                        --page-muted: rgba(242,242,242,0.84);
                        --page-accent: ${accent};
                        --page-shadow: 0 24px 60px rgba(0,0,0,0.36);
                        font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", system-ui, "Segoe UI", sans-serif;
                    }
                    :root[data-color-mode="light"] {
                        color-scheme: light;
                        --page-bg-a: transparent;
                        --page-bg-b: #ffffff;
                        --page-text: #000000;
                        --page-card: #ffffff;
                        --page-line: rgba(0,0,0,0.16);
                        --page-muted: rgba(0,0,0,0.74);
                        --page-accent: #000000;
                        --page-shadow: none;
                    }
                    body {
                        margin: 0;
                        min-height: 100vh;
                        display: grid;
                        place-items: center;
                        background:
                            radial-gradient(circle at top, var(--page-bg-a), transparent 40%),
                            var(--page-bg-b);
                        color: var(--page-text);
                    }
                    .card {
                        width: min(520px, calc(100vw - 32px));
                        padding: 28px;
                        border-radius: 24px;
                        background: var(--page-card);
                        border: 1px solid var(--page-line);
                        box-shadow: var(--page-shadow);
                    }
                    .eyebrow {
                        display: inline-flex;
                        align-items: center;
                        gap: 8px;
                        padding: 6px 12px;
                        border-radius: var(--ds-radius-sm, 3px);
                        border: 1px solid var(--page-line);
                        color: var(--page-accent);
                        font-size: 0.78rem;
                        text-transform: uppercase;
                        letter-spacing: 0.08em;
                    }
                    h1 {
                        margin: 14px 0 8px;
                        font-size: clamp(1.5rem, 4vw, 2rem);
                    }
                    p {
                        margin: 0;
                        line-height: 1.7;
                        color: var(--page-muted);
                    }
                </style>
            </head>
            <body>
                <article class="card">
                    <span class="eyebrow">VinSec appeal action</span>
                    <h1>${escapeHtml(input.title)}</h1>
                    <p>${escapeHtml(input.message)}</p>
                </article>
            </body>
        </html>
    `;
};

export async function GET(req: Request, res: Response) {
    const appealId =
        typeof req.query?.appealId === "string" ? req.query.appealId.trim() : "";
    const banId =
        typeof req.query?.banId === "string" ? req.query.banId.trim() : "";
    const expiresRaw =
        typeof req.query?.expires === "string" ? req.query.expires.trim() : "";
    const signature =
        typeof req.query?.signature === "string" ? req.query.signature.trim() : "";

    const verification = verifyAppealActionSignature({
        action: "accept",
        appealId,
        banId,
        expiresRaw,
        signature,
    });
    if (!verification.ok) {
        return res
            .status(403)
            .type("html")
            .send(
                renderResult({
                    title: "Appeal action rejected",
                    message: verification.error,
                    tone: "error",
                })
            );
    }

    const removedByAppeal = await removeBanByAppealId(verification.appealId);
    const removedByBan =
        !removedByAppeal && verification.banId
            ? await removeBanById(verification.banId)
            : null;
    const removed = removedByAppeal ?? removedByBan;

    if (!removed) {
        return res
            .status(200)
            .type("html")
            .send(
                renderResult({
                    title: "Appeal already processed",
                    message:
                        "No active VinSec ban remained for this appeal. It may already have been accepted or lifted.",
                    tone: "info",
                })
            );
    }

    logMessage(
        `VinSec appeal accepted via signed webhook action for ban ${removed.id}.`,
        "security"
    );

    return res
        .status(200)
        .type("html")
        .send(
            renderResult({
                title: "Appeal accepted",
                message: `VinSec lifted ban ${removed.id}. The appeal has been accepted.`,
                tone: "success",
            })
        );
}
