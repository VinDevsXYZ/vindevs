import type { Request, Response } from "express";
import { escapeHtml, renderPage } from "@utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/portfolios/terms";
import { portfolioTerms } from "@contracts/legal";

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell } = result.envelope;

    const body = `
        <style>
            .terms-panel ol {
                margin: 0;
                padding-left: 24px;
                display: grid;
                gap: 12px;
                color: var(--text-muted);
                line-height: 1.7;
            }
            .terms-panel ol li::marker {
                color: var(--text-subtle);
            }
            .terms-panel .terms-panel__footer {
                margin: 16px 0 0;
                color: var(--text-subtle);
            }
        </style>
        <section class="hero">
            <div>
                <div class="subtle">Portfolios</div>
                <h1>${escapeHtml(portfolioTerms.heading)}</h1>
                <p>${escapeHtml(portfolioTerms.intro)}</p>
            </div>
        </section>
        <article class="panel terms-panel">
            <ol>
                ${portfolioTerms.clauses.map((clause) => `<li>${escapeHtml(clause)}</li>`).join("\n                ")}
            </ol>
            <p class="terms-panel__footer">${escapeHtml(portfolioTerms.footer)}</p>
        </article>
    `;

    return res.send(
        renderPage({ ...shell, body })
    );
}
