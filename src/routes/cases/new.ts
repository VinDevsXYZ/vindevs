import type { Request, Response } from "express";
import { renderPage } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/cases/new";

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind === "redirect") return res.redirect(result.status ?? 302, result.location);
    if (result.kind !== "view") return res.status(500).end();
    const { shell } = result.envelope;

    const body = `
        <section class="deal-wiz-shell">
            <header class="deal-wiz-head">
                <a class="ghost-button" href="/workspaces">← Workspaces</a>
                <span class="deal-cmd-eyebrow">New protected deal</span>
                <h1>Who are you hiring?</h1>
                <p>Start a protected, milestone-based deal. Every step is funded, reviewable, and saved as evidence.</p>
            </header>
            <form class="deal-wiz" data-deal-wizard autocomplete="off">
                <div class="deal-wiz-progress" role="progressbar" aria-valuemin="1" aria-valuemax="3" aria-valuenow="1" aria-label="Deal setup progress"><span data-wiz-progress></span></div>

                <section class="wiz-step is-active" data-step="0">
                    <h2 class="deal-wiz-step-title">Step 1 of 3 &middot; Choose a creator</h2>
                    <div class="deal-wiz-search">
                        <input class="wiz-field" type="text" data-user-search placeholder="Search name, username, or Discord ID…" />
                        <button type="button" class="wiz-nav-btn wiz-nav-btn--ghost" data-best-match>Find best match</button>
                    </div>
                    <div class="deal-wiz-results" data-search-results><p class="deal-wiz-hint">Search a creator, or let VinDevs surface the best match from the marketplace.</p></div>
                    <div class="deal-wiz-chosen" data-chosen hidden></div>
                    <input type="hidden" name="developerId" data-developer-id />
                </section>

                <section class="wiz-step" data-step="1" hidden>
                    <h2 class="deal-wiz-step-title">Step 2 of 3 &middot; Deal model</h2>
                    <p class="deal-wiz-hint">Different models carry different protections and tax handling.</p>
                    <div class="deal-wiz-models u-grid-10">
                        <label class="deal-wiz-model"><input type="radio" name="model" value="B2C" /><strong>B2C</strong><span>A business hiring a creator</span></label>
                        <label class="deal-wiz-model is-active"><input type="radio" name="model" value="C2C" checked /><strong>C2C</strong><span>A creator hiring a creator</span></label>
                        <label class="deal-wiz-model"><input type="radio" name="model" value="B2B" /><strong>B2B</strong><span>Business to business</span></label>
                    </div>
                </section>

                <section class="wiz-step" data-step="2" hidden>
                    <h2 class="deal-wiz-step-title">Step 3 of 3 &middot; Budget &amp; scope</h2>
                    <label class="deal-wiz-label">Project title<input class="wiz-field" name="title" maxlength="120" placeholder="e.g. HUD redesign" /></label>
                    <label class="deal-wiz-label">Budget (USD)<input class="wiz-field" name="budgetUsd" type="number" min="0" step="1" placeholder="850" /></label>
                    <label class="deal-wiz-label">Scope<textarea class="wiz-field wiz-field--area" name="summary" rows="4" maxlength="2000" placeholder="What needs building? Milestones, deadline, deliverables…"></textarea></label>
                </section>

                <div class="deal-wiz-nav">
                    <button type="button" class="wiz-nav-btn wiz-nav-btn--ghost" data-wiz-back hidden>Back</button>
                    <button type="button" class="wiz-nav-btn wiz-nav-btn--primary" data-wiz-next>Continue</button>
                    <button type="submit" class="wiz-nav-btn wiz-nav-btn--primary" data-wiz-submit hidden>Send Offer</button>
                </div>
                <p class="deal-wiz-error" data-wiz-error hidden></p>
            </form>
        </section>
        <script defer src="/ux/deal-wizard.js?v=20260812-cases-audit-b"></script>
    `;

    return res.send(
        renderPage({ ...shell, body })
    );
}
