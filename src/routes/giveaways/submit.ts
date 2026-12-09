/**
 * Sponsor a giveaway.
 *
 * Open to anyone signed in. The rules are stated on the page rather than
 * discovered through a rejection, and digital prize codes are encrypted the
 * moment they arrive.
 */

import type { Request, Response } from "express";
import { escapeHtml, renderPage } from "@/utils/render";
import { buildViewContext } from "@/views/_context";
import { load } from "@/views/giveaways/submit";
import { CE_ASSET_VERSION } from "@/routes/staff/events/_shell";

const esc = (value: unknown) => escapeHtml(String(value ?? ""));

export async function GET(req: Request, res: Response) {
    const result = await load(buildViewContext(req));
    if (result.kind !== "view") return res.status(500).end();
    const { shell, data: { canSubmit, csrfToken, prizeKinds, requirements, ruleText, escrowNotice } } = result.envelope;

    const form = canSubmit
        ? `
            <form class="ce-card" data-ce-form action="/api/ce/giveaways">
                <div class="ce-section ce-stack-5">
                    <div class="ce-field">
                        <label for="prizeName">What is the prize</label>
                        <input class="ce-input" id="prizeName" name="prizeName" required maxlength="120"
                            placeholder="$25 Roblox gift card" />
                        <p class="ce-help">It has to be something that can actually be handed over. "Free UI" or "a surprise" is not a prize.</p>
                    </div>

                    <div class="ce-grid-2">
                        <div class="ce-field">
                            <label for="prizeKind">Type</label>
                            <select class="ce-select" id="prizeKind" name="prizeKind">
                                ${prizeKinds.map(
                                    (prize) => `<option value="${prize.kind}">${esc(prize.label)}</option>`,
                                ).join("")}
                            </select>
                        </div>
                        <div class="ce-field">
                            <label for="prizeValueUsd">Value in USD</label>
                            <input class="ce-input" id="prizeValueUsd" name="prizeValueUsd" type="number"
                                min="0" step="0.01" required />
                            <p class="ce-help">Minimum $5. Nitro Basic at $3 is the one standing exemption.</p>
                        </div>
                    </div>

                    <div class="ce-field">
                        <label for="prizeDetail">Anything else about it</label>
                        <textarea class="ce-textarea" id="prizeDetail" name="prizeDetail" maxlength="500"></textarea>
                    </div>

                    <fieldset class="ce-fieldset">
                        <legend>Proof and escrow</legend>
                        <div class="ce-field">
                            <label for="proofUrl">Proof of ownership</label>
                            <input class="ce-input" id="proofUrl" name="proofUrl" type="url"
                                placeholder="Link to a screenshot or receipt" />
                            <p class="ce-help">Required before a Senior can approve it.</p>
                        </div>
                        <div class="ce-field">
                            <label for="escrowCode">Prize code, if it is digital</label>
                            <input class="ce-input" id="escrowCode" name="escrowCode" autocomplete="off"
                                placeholder="Held encrypted until the winner claims it" />
                            <p class="ce-help">${esc(escrowNotice)}</p>
                        </div>
                    </fieldset>

                    <div class="ce-grid-2">
                        <div class="ce-field">
                            <label for="entryRequirement">Who should be able to enter</label>
                            <select class="ce-select" id="entryRequirement" name="entryRequirement">
                                ${Object.entries(requirements)
                                    .map(
                                        ([key, label]) =>
                                            `<option value="${key}"${key === "VERIFIED" ? " selected" : ""}>${esc(
                                                label,
                                            )}</option>`,
                                    )
                                    .join("")}
                            </select>
                            <p class="ce-help">Management confirms this at launch. Whatever you pick, entry stays free. A premium restriction automatically keeps a no-cost route open with the same odds.</p>
                        </div>
                        <div class="ce-field">
                            <label for="durationHours">How long it should run (hours)</label>
                            <input class="ce-input" id="durationHours" name="durationHours" type="number"
                                min="1" max="720" value="48" />
                        </div>
                    </div>

                    <p class="ce-error" data-ce-form-error hidden></p>
                    <button class="ce-btn ce-btn--primary ce-btn--lg" type="submit">Submit for review</button>
                </div>
            </form>
        `
        : `
            <div class="ce-empty">
                <h3>Sign in to sponsor a giveaway</h3>
                <p>Your account is how the team reaches you about the prize.</p>
                <a class="ce-btn ce-btn--primary" href="/login/start?next=%2Fgiveaways%2Fsubmit">Sign in</a>
            </div>
        `;

    const body = `
        <link rel="stylesheet" href="/ux/ce-events.css?v=${CE_ASSET_VERSION}" />
        <div class="ce-surface">
            <header class="ce-hero">
                <div>
                    <p class="ce-eyebrow">Giveaways</p>
                    <h1>Sponsor a giveaway</h1>
                    <p class="ce-hero__lede">Put up a prize and the site runs the rest: a Senior validates it, management launches it, and the winner is drawn and paid without anyone handling it manually.</p>
                </div>
                <div class="ce-hero__panel">
                    <div class="ce-hero__prize">
                        <span class="ce-caption">Before you start</span>
                        <strong>The rules</strong>
                    </div>
                    <ul class="ce-prose ce-prose--sm">
                        ${ruleText.map((rule) => `<li>${esc(rule)}</li>`).join("")}
                    </ul>
                </div>
            </header>

            <section class="ce-section">${form}</section>
        </div>
        <script defer src="/ux/ce-events.js?v=${CE_ASSET_VERSION}"></script>
    `;

    res.send(
        renderPage({ ...shell, body, csrfToken }),
    );
}
